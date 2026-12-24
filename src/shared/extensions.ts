export type McpScope = 'local' | 'lan' | 'public'
export type McpAuth = 'bearer' | 'apiKey'
export type McpConnection = {
  generation?: string
  signature?: string
  name: string
  url: string
  scope?: McpScope
  auth?: McpAuth
  enabled: boolean
  tools: string[]
  description?: string
  toolDescriptions?: Record<string, string>
}
export type ExtensionChange =
  | { action: 'connect'; url: string; name: string; scope?: McpScope; allowLan?: boolean; auth?: McpAuth; secret?: string }
  | { action: 'remove' | 'toggle' | 'refresh'; name: string }
