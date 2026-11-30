//对话消息类型
export interface ChatMessage {
    role: 'user' | 'assistant' | 'system'
    content: string
}

//AI 请求参数
export interface ChatParams {
    model: string
    messages: ChatMessage[]
    stream?: boolean
    enable_thinking?: boolean
    response_format?: {
        type: 'text' | 'json_object'
    }
}

//标准化错误
export interface AIError {
     code:number
     message:string
}




