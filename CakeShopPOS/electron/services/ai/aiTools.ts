import type Anthropic from '@anthropic-ai/sdk'
import { type AITool, type AIUserRole } from './aiToolHelpers'
import { productTools } from './aiToolsProducts'
import { businessTools } from './aiToolsBusiness'
import { writeTools } from './aiToolsWrite'
import { reportTools } from './aiReports'
import { insightTools } from './aiInsights'

/**
 * AI tool registry.
 *
 * Every tool Nexi can call is listed here. Tools only touch data through the
 * existing repositories, so business rules (stock batches, FIFO, sync queue)
 * stay in one place. The model never writes SQL.
 *
 * access = 'read'  -> runs immediately
 * access = 'write' -> only creates a pending action (review card) the user must confirm
 */

export { ToolInputError, type AITool, type AIToolContext, type AIUserRole } from './aiToolHelpers'

const ALL_TOOLS: AITool[] = [...productTools, ...businessTools, ...insightTools, ...reportTools, ...writeTools]

export const aiTools = {
  /** Tools visible to this role, in a fixed order (keeps the prompt cache stable). */
  forRole(role: AIUserRole): AITool[] {
    return ALL_TOOLS.filter((t) => !t.roles || t.roles.includes(role))
  },

  /**
   * Not using `strict: true`: strict schemas cap how many union-typed (nullable)
   * params a request may carry, and this tool set exceeds that. Every input is
   * validated by the tool's own helpers instead (bad input -> is_error result,
   * the model corrects itself). Nullable params are sent as optional.
   */
  toApiTools(tools: AITool[]): Anthropic.Beta.BetaTool[] {
    return tools.map((t) => {
      const props = (t.input_schema.properties || {}) as Record<string, { type?: unknown }>
      const isNullable = (k: string) => Array.isArray(props[k]?.type) && (props[k].type as unknown[]).includes('null')
      return {
        name: t.name,
        description: t.description,
        input_schema: {
          ...t.input_schema,
          required: (t.input_schema.required || []).filter((k) => !isNullable(k))
        }
      }
    })
  },

  find(name: string, role: AIUserRole): AITool | undefined {
    return this.forRole(role).find((t) => t.name === name)
  }
}
