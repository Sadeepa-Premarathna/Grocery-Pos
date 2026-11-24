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
  const lastDispatchedRef = useRef<{ code: string; time: number }>({ code: '', time: 0 })
  const onScanRef = useRef(onScan)
  onScanRef.current = onScan

  useEffect(() => {
    if (!enabled) {
      bufferRef.current = ''
      keyIntervalsRef.current = []
      return
    }

    const cleanScanString = (val: string) => val.replace(/[\r\n\t\x00-\x1F\x7F]/g, '').trim()

    const clearInputValue = (el: HTMLInputElement | HTMLTextAreaElement, nextVal: string) => {
      const proto =
        el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
      const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
      if (nativeSetter) {
        nativeSetter.call(el, nextVal)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      } else {
        el.value = nextVal
      }
    }

    const dispatchScan = (code: string) => {
      const now = Date.now()
      // Prevent duplicate ghost trigger for exact same barcode within 250ms
      if (lastDispatchedRef.current.code === code && now - lastDispatchedRef.current.time < 250) {
        return
      }
      lastDispatchedRef.current = { code, time: now }
      onScanRef.current(code)
    }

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

      // Scanners send characters rapidly (5ms - 85ms typically). Allow up to 220ms pause
      // so brief React/Electron render stalls never slice off leading barcode digits.
      if (timeDiff > 220) {
        bufferRef.current = ''
        keyIntervalsRef.current = []
      }

      if (e.key === 'Enter' || e.key === 'Tab') {
        let scanned = cleanScanString(bufferRef.current)
        const intervals = keyIntervalsRef.current
        const avgInterval =
          intervals.length > 0
            ? intervals.reduce((a, b) => a + b, 0) / intervals.length
            : 999

        // Dedicated barcode inputs hold the complete scanned text even if a key event interval spiked
        if (isDedicatedBarcodeInput && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
          const inputVal = cleanScanString(target.value || '')
          if (inputVal.length >= minLength) {
            scanned = inputVal
          }
        }

        const isRapidHardwareBurst =
          scanned.length >= Math.max(4, minLength) &&
          intervals.length >= Math.max(3, minLength - 1) &&
          avgInterval <= 85 &&
          timeDiff <= 220

        if (!isInput && scanned.length >= minLength) {
          e.preventDefault()
          e.stopPropagation()
          e.stopImmediatePropagation()
          bufferRef.current = ''
          keyIntervalsRef.current = []
          dispatchScan(scanned)
          return
        }

        if (isInput && (isDedicatedBarcodeInput || (captureInInputs && isRapidHardwareBurst))) {
          e.preventDefault()
          e.stopPropagation()
          e.stopImmediatePropagation()

          // If scanned into a non-barcode text input (like Product Name or Search),
          // strip the rapidly-typed barcode characters that were just inserted into that input
          if (!isDedicatedBarcodeInput && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
            const currentVal = target.value || ''
            if (currentVal.endsWith(scanned)) {
              clearInputValue(target, currentVal.slice(0, currentVal.length - scanned.length))
            }
          }

          bufferRef.current = ''
          keyIntervalsRef.current = []
          if (scanned.length >= minLength) {
            dispatchScan(scanned)
          }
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
