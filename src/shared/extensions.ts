export type McpConnection = { generation?: string; signature?: string; name: string; url: string; enabled: boolean; tools: string[] }
export type ExtensionChange =
  | { action: 'connect'; url: string; name: string }
  | { action: 'remove' | 'toggle' | 'refresh'; name: string }
