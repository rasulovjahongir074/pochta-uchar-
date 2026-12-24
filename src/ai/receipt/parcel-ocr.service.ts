import { z } from 'zod';
import { LlmClient } from '../openai-client';

const NullableStringOrNumber = z
  .union([z.string(), z.number()])
  .nullable()
  .optional()
  .transform((v) => (v === null || v === undefined ? null : String(v)));

export const ParcelOcrSchema = z.object({
  parcelCode: NullableStringOrNumber,
  trackingNumber: NullableStringOrNumber,
  visibleAmount: NullableStringOrNumber,
});

export type ParcelOcrResult = z.infer<typeof ParcelOcrSchema>;

export class ParcelOcrService {
  constructor(private readonly llm: LlmClient) {}

  /**
   * Zakas rasmidan Zakas ID, tracking/shtrix-kod va ko'rinadigan summani o'qiydi.
   * MUHIM: Natija avtomatik saqlanmaydi; xodim tasdiqlaganidan keyin saqlanadi.
   */
  async extractFromPhotoUrl(imageUrl: string): Promise<ParcelOcrResult> {
    if (!imageUrl.trim()) {
      throw new Error('INVALID_INPUT: Rasm URL manzili bo‘sh.');
    }
    if (!this.llm.isConfigured()) {
      throw new Error('AI_NOT_CONFIGURED: OCR uchun OPENAI_API_KEY sozlanmagan.');
    }

    const rawJson = await this.llm.complete(
      [
        {
          role: 'system',
          content:
            'Zakas/posilka yorlig‘i rasmidan quyidagi maydonlarni JSON formatda ajrat: ' +
            'parcelCode (zakas ID raqami yoki null), ' +
            'trackingNumber (shtrix-kod yoki tracking raqami yoki null), ' +
            'visibleAmount (faqat raqam, masalan "150000" yoki null).',
        },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Ushbu zakas rasmidagi ID, shtrix-kod va summani o‘qi.' },
            { type: 'image_url', image_url: { url: imageUrl } },
          ],
        },
      ],
      { jsonMode: true }
    );

    const cleaned = rawJson
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned) as unknown;
    return ParcelOcrSchema.parse(parsed);
  }
}
