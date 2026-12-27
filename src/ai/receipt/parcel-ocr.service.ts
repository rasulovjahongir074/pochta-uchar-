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
  hasDeliveryService: z
    .union([z.boolean(), z.string()])
    .nullable()
    .optional()
    .transform((v) => v === true || String(v).toLowerCase() === 'true'),
  isPaid: z
    .union([z.boolean(), z.string()])
    .nullable()
    .optional()
    .transform((v) => v === true || String(v).toLowerCase() === 'true'),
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
            'UCHAR EXPRESS posilka yorlig‘i (chek) rasmidan quyidagi maydonlarni JSON formatda ajrat:\n' +
            '- parcelCode: "ID:" yonidagi raqam (masalan "1232402", yo‘q bo‘lsa null)\n' +
            '- trackingNumber: shtrix-kod yoki tracking raqami (yo‘q bo‘lsa null)\n' +
            '- visibleAmount: "Jami:" yoki "Narx:" yonidagi summa faqat raqamda, vergul/bo‘shliqsiz (masalan "71000", yo‘q bo‘lsa null)\n' +
            '- hasDeliveryService: agar yorliqning pastida "Servislar : Yetkazib berish" yoki "Yetkazib berish" yozuvi bo‘lsa true, bo‘lmasa false\n' +
            '- isPaid: agar yorliqda "To\'langan" (oldindan to\'langan) deb yozilgan bo‘lsa true; agar "To\'lanmagan" deb yozilgan bo‘lsa false.',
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
