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
  constructor(
    private readonly apiKey: string,
    private readonly model: string = 'gpt-4o-mini'
  ) {}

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

    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages,
        temperature: 0.1,
        ...(options?.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`AI_API_ERROR: OpenAI API xatoligi (${response.status}): ${errorText}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new Error('AI_EMPTY_RESPONSE: OpenAI javob qaytarmadi.');
    }
    return content;
  }
}
