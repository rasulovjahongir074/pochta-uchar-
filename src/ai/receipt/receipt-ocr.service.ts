import { z } from 'zod';
import { LlmClient } from '../openai-client';

const NullableStr = z
  .union([z.string(), z.number()])
  .nullable()
  .optional()
  .transform((v) => (v === null || v === undefined ? null : String(v)));

export const ReceiptOcrSchema = z.object({
  amount: NullableStr,
  date: NullableStr,
  merchant: NullableStr,
  receiptNumber: NullableStr,
});

export type ReceiptOcrResult = z.infer<typeof ReceiptOcrSchema>;

export class ReceiptOcrService {
  constructor(private readonly llm: LlmClient) {}

  /**
   * Chek rasmidan ma'lumotlarni ajratib beradi.
   * MUHIM: Natija avtomatik ravishda bazaga saqlanmaydi;
   * xodim yoki administrator tasdiqlaganidan keyingina saqlanadi.
   */
  async extractFromImageUrl(imageUrl: string): Promise<ReceiptOcrResult> {
    if (!imageUrl.trim()) {
      throw new Error('INVALID_INPUT: Chek rasmi URL manzili bo‘sh.');
    }

    if (!this.llm.isConfigured()) {
      throw new Error(
        'AI_NOT_CONFIGURED: Chek OCR uchun OPENAI_API_KEY sozlanishi kerak.'
      );
    }

    const rawJson = await this.llm.complete(
      [
        {
          role: 'system',
          content:
            'Chek rasmidan quyidagi maydonlarni JSON formatda ajrat: ' +
            'amount (faqat raqam va nuqta, masalan "45000.00" yoki null), ' +
            'date (YYYY-MM-DD yoki null), merchant (savdo nuqtasi nomi yoki null), ' +
            'receiptNumber (chek raqami yoki null).',
        },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Ushbu chek rasmini o‘qi va JSON qaytar.' },
            { type: 'image_url', image_url: { url: imageUrl } },
          ],
        },
      ],
      { jsonMode: true }
    );

    const parsed = JSON.parse(rawJson) as unknown;
    return ReceiptOcrSchema.parse(parsed);
  }
}
