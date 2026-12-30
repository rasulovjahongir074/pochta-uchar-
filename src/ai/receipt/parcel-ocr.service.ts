import { z } from 'zod';
import { LlmClient } from '../openai-client';

const NullableStringOrNumber = z
  .union([z.string(), z.number()])
  .nullable()
  .optional()
  .transform((v) => (v === null || v === undefined ? null : String(v)));

export const ParcelOcrSchema = z
  .object({
    parcelCode: NullableStringOrNumber,
    trackingNumber: NullableStringOrNumber,
    visibleAmount: NullableStringOrNumber,
    hasDeliveryService: z
      .union([z.boolean(), z.string()])
      .nullable()
      .optional()
      .transform((v) => v === true || String(v).toLowerCase() === 'true'),
    recipientName: NullableStringOrNumber,
    recipientPhone: NullableStringOrNumber,
    paymentStatusText: NullableStringOrNumber,
    isPaid: z
      .union([z.boolean(), z.string()])
      .nullable()
      .optional()
      .transform((v) => v === true || String(v).toLowerCase() === 'true'),
  })
  .transform((data) => {
    const status = (data.paymentStatusText ?? '').toLowerCase().replace(/['`’‘]/g, '');
    const textSaysUnpaid = status.includes('tolanmagan');
    const textSaysPaid = !textSaysUnpaid && status.includes('tolangan');
    return {
      ...data,
      recipientPhone: data.recipientPhone
        ? data.recipientPhone.replace(/[^\d+]/g, '') || null
        : null,
      isPaid: textSaysUnpaid ? false : textSaysPaid ? true : data.isPaid,
    };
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
            '- recipientName: "Qabul qiluvchi" bo‘limidagi "Ism :" yonidagi ism (yo‘q bo‘lsa null)\n' +
            '- recipientPhone: "Qabul qiluvchi" bo‘limidagi "Tel :" yonidagi telefon raqami faqat raqamlarda (masalan "941729502", Yuboruvchi telefonini OLMA! yo‘q bo‘lsa null)\n' +
            '- paymentStatusText: "Narx :" qatori ostida yozilgan aniq so‘zni ko‘chirib yoz ("To\'langan" yoki "To\'lanmagan", yo‘q bo‘lsa null)\n' +
            '- isPaid: DIQQAT! Yorliqda "Narx :" ostida "To\'langan" (qisqa so‘z, "ma" yo‘q) deb yozilgan bo‘lsa true; agar "To\'lanmagan" ("ma" bor) deb yozilgan bo‘lsa false. Rasm 90° yoki 180° burilgan bo‘lsa ham diqqat bilan o‘qi.',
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
