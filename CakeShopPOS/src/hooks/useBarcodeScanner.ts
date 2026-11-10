import { useEffect, useRef } from 'react'

/**
 * Plays a short POS barcode scanner beep using the Web Audio API (no external audio files required).
 */
export const playScanBeep = (type: 'success' | 'error' = 'success') => {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()

    if (type === 'success') {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(1250, ctx.currentTime)
      gain.gain.setValueAtTime(0.12, ctx.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.085)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start()
      osc.stop(ctx.currentTime + 0.09)
      setTimeout(() => ctx.close().catch(() => {}), 150)
    } else {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sawtooth'
      osc.frequency.setValueAtTime(300, ctx.currentTime)
      osc.frequency.setValueAtTime(240, ctx.currentTime + 0.1)
      gain.gain.setValueAtTime(0.14, ctx.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start()
      osc.stop(ctx.currentTime + 0.23)
      setTimeout(() => ctx.close().catch(() => {}), 300)
    }
  } catch (_) {
    // Ignore audio context errors if blocked
  }
}

export interface BarcodeScannerOptions {
  /**
   * When true, even if an INPUT/TEXTAREA is focused, rapid hardware scanner bursts
   * (< 45ms per keystroke, >= 4 characters, ending with Enter/Tab) will be intercepted,
   * cleaned from the focused input, and passed to onScan.
   */
  captureInInputs?: boolean
  /**
   * Minimum barcode character length to trigger onScan (default: 3)
   */
  minLength?: number
  /**
   * Whether the scanner listener is active (default: true)
   */
  enabled?: boolean
}

/**
 * Listens for hardware USB / Bluetooth / 2.4GHz Barcode Scanners
 * (rapid keyboard keystrokes ending with Enter or Tab)
 */
export const useBarcodeScanner = (
  onScan: (barcode: string) => void,
  options: BarcodeScannerOptions = {}
) => {
  const { captureInInputs = false, minLength = 3, enabled = true } = options
  const bufferRef = useRef<string>('')
  const lastKeyTimeRef = useRef<number>(0)
  const keyIntervalsRef = useRef<number[]>([])
  const onScanRef = useRef(onScan)
  onScanRef.current = onScan

  useEffect(() => {
    if (!enabled) return

    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore modifier combinations (Ctrl+V, Alt+..., etc.) except Shift for uppercase barcode chars
      if (e.ctrlKey || e.altKey || e.metaKey) {
        return
      }

      const target = e.target as HTMLElement | null
      const tagName = target?.tagName || ''
      const isInput = tagName === 'INPUT' || tagName === 'TEXTAREA' || target?.isContentEditable
      const isDedicatedBarcodeInput = target?.getAttribute?.('data-barcode-input') === 'true'

      const currentTime = Date.now()
      const timeDiff = currentTime - lastKeyTimeRef.current

      // Scanners send characters very rapidly (typically 5ms - 50ms per key).
      // Reset buffer if pause is longer than 90ms.
      if (timeDiff > 90) {
        bufferRef.current = ''
        keyIntervalsRef.current = []
      }

      if (e.key === 'Enter' || e.key === 'Tab') {
        const scanned = bufferRef.current.trim()
        const intervals = keyIntervalsRef.current
        const avgInterval =
          intervals.length > 0
            ? intervals.reduce((a, b) => a + b, 0) / intervals.length
            : 999

        const isRapidHardwareBurst =
          scanned.length >= Math.max(4, minLength) &&
          intervals.length >= Math.max(3, minLength - 1) &&
          avgInterval <= 45 &&
          timeDiff <= 90

        if (!isInput && scanned.length >= minLength) {
          e.preventDefault()
          e.stopPropagation()
          bufferRef.current = ''
          keyIntervalsRef.current = []
          onScanRef.current(scanned)
          return
        }

        if (isInput && (isDedicatedBarcodeInput || (captureInInputs && isRapidHardwareBurst))) {
          e.preventDefault()
          e.stopPropagation()

          // If scanned into a non-barcode text input (like Product Name or Search),
          // strip the rapidly-typed barcode characters that were just inserted into that input
          if (!isDedicatedBarcodeInput && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
            const currentVal = target.value || ''
            if (currentVal.endsWith(scanned)) {
              const cleanedVal = currentVal.slice(0, currentVal.length - scanned.length)
              const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
                window.HTMLInputElement.prototype,
                'value'
              )?.set
              if (nativeInputValueSetter) {
                nativeInputValueSetter.call(target, cleanedVal)
                target.dispatchEvent(new Event('input', { bubbles: true }))
              } else {
                target.value = cleanedVal
              }
            }
          }

          bufferRef.current = ''
          keyIntervalsRef.current = []
          onScanRef.current(scanned)
          return
        }

        bufferRef.current = ''
        keyIntervalsRef.current = []
      } else if (e.key.length === 1) {
        if (bufferRef.current.length > 0) {
          keyIntervalsRef.current.push(timeDiff)
        }
        bufferRef.current += e.key
        lastKeyTimeRef.current = currentTime
      }
    }

    // Use capture phase so we can intercept Enter before AntD Form submits
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [captureInInputs, minLength, enabled])
}
