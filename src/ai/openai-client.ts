export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content:
    | string
    | Array<
        | { type: 'text'; text: string }
        | { type: 'image_url'; image_url: { url: string } }
      >;
}

export interface LlmClient {
  isConfigured(): boolean;
  complete(messages: ChatMessage[], options?: { jsonMode?: boolean }): Promise<string>;
}

export class OpenAiClient implements LlmClient {
  private readonly baseUrl: string;
  private readonly model: string;

  constructor(
    private readonly apiKey: string,
    model: string = 'gpt-4o-mini',
    baseUrl: string = ''
  ) {
    const isGroq = apiKey.trim().startsWith('gsk_');
    this.baseUrl = (
      baseUrl.trim() ||
      (isGroq ? 'https://api.groq.com/openai/v1' : 'https://api.openai.com/v1')
    ).replace(/\/+$/, '');

    this.model =
      isGroq && (model === 'gpt-4o-mini' || model === 'llama-3.3-70b-versatile')
        ? 'qwen/qwen3.8-27b'
        : model;
  }

  isConfigured(): boolean {
    return this.apiKey.trim().length > 0;
  }

  async complete(
    messages: ChatMessage[],
    options?: { jsonMode?: boolean }
  ): Promise<string> {
    if (!this.isConfigured()) {
      throw new Error('AI_NOT_CONFIGURED: OPENAI_API_KEY sozlanmagan.');
    }

    const hasImage = messages.some(
      (m) =>
        Array.isArray(m.content) &&
        m.content.some((part) => part.type === 'image_url')
    );

    const effectiveModel =
      hasImage && this.baseUrl.includes('groq.com')
        ? 'qwen/qwen3.8-27b'
        : this.model;

    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: effectiveModel,
        messages,
        temperature: 0.1,
        max_tokens: 500,
        ...(options?.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`AI_API_ERROR: AI API xatoligi (${response.status}): ${errorText}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new Error('AI_EMPTY_RESPONSE: AI javob qaytarmadi.');
    }
    return content;
  }
}
