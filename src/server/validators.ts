import { z } from 'zod';

export const loginSchema = z.object({
  username: z.string().trim().min(1, 'Username is required'),
  password: z.string().min(1, 'Password is required'),
});

const DISALLOWED_DEFAULT_PASSWORDS = new Set(['admin123', 'editor123', 'admin', 'editor', 'tpl123']);

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z
      .string()
      .min(6, 'New password must be at least 6 characters long')
      .max(128, 'Password too long'),
  })
  .superRefine((val, ctx) => {
    if (val.newPassword === val.currentPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['newPassword'],
        message: 'New password must be different from current password.',
      });
    }
    if (DISALLOWED_DEFAULT_PASSWORDS.has(val.newPassword.trim().toLowerCase())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['newPassword'],
        message: 'Cannot use a weak or default password.',
      });
    }
  });

export const deliveryStockLinkSchema = z.object({
  receiveId: z.string().trim().min(1),
  batch: z.string().trim().default(''),
  knittingPo: z.string().trim().default(''),
  yarnLot: z.string().trim().default(''),
  usedKg: z.coerce.number().positive('Used KG must be greater than 0'),
  usedRolls: z.coerce.number().int().min(0).optional(),
  linkedAt: z.string().trim().optional(),
  linkedBy: z.string().trim().optional(),
});

export const deliveryGradeSchema = z.enum(['A', 'B', 'C', 'D', 'Sample']);

export const deliveryCreateSchema = z.object({
  id: z.string().trim().min(1).optional(),
  sl: z.coerce.number().int().positive().optional(),
  orderType: z.enum(['Bulk', 'Sample']).optional(),
  grade: deliveryGradeSchema.optional(),
  development: z.string().trim().min(1, 'Development code is required'),
  batch: z.string().trim().min(1, 'Batch code is required'),
  customerName: z.string().trim().optional(),
  salesOrder: z.string().trim().optional(),
  rollQty: z.coerce.number().int().min(1, 'Roll quantity must be at least 1'),
  kgQty: z.coerce.number().positive('KG quantity must be greater than 0'),
  priority: z.enum(['Regular', 'High', 'Hold']).default('Regular'),
  color: z.string().trim().optional(),
  remarks: z.string().trim().optional(),
  receivedAt: z.string().trim().min(1, 'receivedAt is required'),
  receivedBy: z.string().trim().min(1).default('Admin'),
  status: z.enum(['Pending', 'Delivered']).default('Pending'),
  deliveredAt: z.string().nullable().optional(),
  deliveredBy: z.string().nullable().optional(),
  shortQty: z.coerce.number().optional(),
  linkedReceives: z.array(deliveryStockLinkSchema).optional(),
  requisitionImage: z.string().optional(),
  requisitionImageMimeType: z.string().optional(),
  createdAt: z.string().optional(),
  isCancelled: z.boolean().optional(),
});

export const deliveryUpdateFieldsSchema = z
  .object({
    sl: z.coerce.number().int().positive().optional(),
    orderType: z.enum(['Bulk', 'Sample']).optional(),
    grade: deliveryGradeSchema.optional(),
    development: z.string().trim().min(1).optional(),
    batch: z.string().trim().min(1).optional(),
    customerName: z.string().trim().optional(),
    salesOrder: z.string().trim().optional(),
    rollQty: z.coerce.number().int().min(1).optional(),
    kgQty: z.coerce.number().positive().optional(),
    priority: z.enum(['Regular', 'High', 'Hold']).optional(),
    color: z.string().trim().optional(),
    remarks: z.string().trim().optional(),
    receivedAt: z.string().trim().min(1).optional(),
    receivedBy: z.string().trim().min(1).optional(),
    status: z.enum(['Pending', 'Delivered']).optional(),
    deliveredAt: z.string().nullable().optional(),
    deliveredBy: z.string().nullable().optional(),
    shortQty: z.coerce.number().optional(),
    linkedReceives: z.array(deliveryStockLinkSchema).optional(),
    requisitionImage: z.string().optional(),
    requisitionImageMimeType: z.string().optional(),
    isCancelled: z.boolean().optional(),
    cancelledAt: z.string().optional(),
    cancelledBy: z.string().optional(),
    cancelReason: z.string().optional(),
  })
  .strict();

export const bulkIdsSchema = z.object({
  ids: z.array(z.string().min(1)).min(1, 'At least one ID is required'),
});

export const userInputSchema = z.object({
  id: z.string().trim().min(1),
  username: z.string().trim().min(2, 'Username must be at least 2 characters').max(64),
  role: z.enum(['admin', 'editor']),
  fullName: z.string().trim().min(1, 'Full name is required').max(120),
  password: z.string().min(6, 'Password must be at least 6 characters').optional(),
  mustChangePassword: z.boolean().optional(),
  lastActive: z.string().optional(),
});

export const scanDocumentSchema = z.object({
  imageBase64: z.string().min(20, 'Valid imageBase64 payload is required'),
  mimeType: z.string().trim().default('image/jpeg'),
  clientApiKey: z.string().trim().optional(),
});
