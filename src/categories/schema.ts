import { z } from "zod";

export const invoiceIdSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const sourceIdSchema = z.string().regex(/^p\d+-(LEFT|RIGHT|FULL)-l\d+$/);
export const categoryIdSchema = z.string().regex(/^cat-[a-z0-9-]{1,64}$/);
export const categoryNameSchema = z.string().trim().min(1).max(60).regex(/^[^\p{Cc}\p{Cf}]+$/u);
export const categorySchema = z.strictObject({ id: categoryIdSchema, name: categoryNameSchema, archived: z.boolean() });
export type Category = z.infer<typeof categorySchema>;
export const createCategorySchema = z.strictObject({ name: categoryNameSchema });
export const updateCategorySchema = z.strictObject({ name: categoryNameSchema.optional(), archived: z.boolean().optional() })
  .refine(value => value.name !== undefined || value.archived !== undefined);
export const assignmentSchema = z.strictObject({
  invoiceId: invoiceIdSchema,
  sourceIds: z.array(sourceIdSchema).min(1).max(200).refine(ids => new Set(ids).size === ids.length),
  categoryId: categoryIdSchema.nullable(),
});
const base = { version: z.literal(1), sequence: z.number().int().positive().safe(), at: z.iso.datetime() };
export const categoryEventSchema = z.discriminatedUnion("type", [
  z.strictObject({ ...base, type: z.literal("CREATE"), category: categorySchema }),
  z.strictObject({ ...base, type: z.literal("UPDATE"), categoryId: categoryIdSchema, changes: updateCategorySchema }),
  z.strictObject({ ...base, type: z.literal("ASSIGN"), assignment: assignmentSchema }),
]);
export type CategoryEvent = z.infer<typeof categoryEventSchema>;
export const storedCategoryEventSchema = z.strictObject({ event: categoryEventSchema, integrity: z.string().regex(/^[a-f0-9]{64}$/) });
export interface CategoryState { categories: Category[]; assignments: Record<string, string | null>; revision: number }
export function assignmentKey(invoiceId: string, sourceId: string): string { return `${invoiceId}|${sourceId}`; }
export function initialCategories(): Category[] {
  return [
    ["food", "Alimentação"], ["transport", "Transporte"], ["home", "Moradia"], ["health", "Saúde"],
    ["education", "Educação"], ["leisure", "Lazer"], ["shopping", "Compras"], ["services", "Serviços"], ["other", "Outros"],
  ].map(([id, name]) => categorySchema.parse({ id: `cat-${id}`, name, archived: false }));
}
