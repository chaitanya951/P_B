import { z } from 'zod';

export const paperSizes = ['A4', 'A3', 'A5', 'Letter', 'Legal'] as const;
export const optionsSchema = z.strictObject({
  colour: z.boolean(), paperSizes: z.array(z.enum(paperSizes)).min(1).max(paperSizes.length)
    .refine((sizes) => new Set(sizes).size === sizes.length),
  duplex: z.boolean(), binding: z.boolean(), lamination: z.boolean(), maxCopies: z.int().min(1).max(999)
});

export const defaults: z.infer<typeof optionsSchema> = {
  colour: true, paperSizes: ['A4'], duplex: false, binding: false, lamination: false, maxCopies: 10
};

export const shopInput = z.strictObject({
  name: z.string().trim().min(2).max(100),
  address: z.string().trim().min(3).max(300),
  phone: z.string().trim().max(32).regex(/^[+0-9 ()-]*$/),
  workingHours: z.string().trim().max(250),
  online: z.boolean(),
  options: optionsSchema
});
export const slugSchema = z.string().regex(/^[a-f0-9]{32}$/);
export type ShopInput = z.infer<typeof shopInput>;
export type Shop = ShopInput & { slug: string; qrVersion: number };
export type PublicShop = Omit<Shop, 'slug' | 'qrVersion'>;

export function readShop(row: Record<string, unknown>): Shop {
  return {
    ...shopInput.parse({
      name: row.name, address: row.address, phone: row.phone, workingHours: row.working_hours,
      online: row.is_online, options: row.supported_options
    }),
    slug: slugSchema.parse(row.slug), qrVersion: z.number().parse(row.qr_version)
  };
}
