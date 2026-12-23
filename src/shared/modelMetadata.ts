export type ModelMetadata = {
  name?: string
  owner?: string
  type?: string
  context?: number
  maxInput?: number
  maxOutput?: number
  vision?: boolean
  capabilities?: string[]
  parameterSize?: string
  quantization?: string
  pricing?: {
    currency: 'CNY' | 'USD'
    input?: number
    output?: number
    cache?: number
    note?: string
  }
}

export type ModelMetadataRequest = {
  model: string
  profileId?: string
}
