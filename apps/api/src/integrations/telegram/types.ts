import { z } from "zod";

/**
 * Subset of the Telegram Bot API update shape that Phase 1 handles.
 * Both `message` (dedicated bot) and `business_message` (Telegram Business connected bot)
 * are ingested by the same pipeline — ADR-003.
 */

export const tgUserSchema = z.object({
  id: z.number(),
  first_name: z.string().default(""),
  last_name: z.string().optional(),
  username: z.string().optional(),
});

export const tgMessageSchema = z.object({
  message_id: z.number(),
  from: tgUserSchema.optional(),
  chat: z.object({ id: z.number(), type: z.string() }),
  date: z.number(),
  text: z.string().optional(),
  caption: z.string().optional(),
  photo: z
    .array(z.object({ file_id: z.string(), width: z.number(), height: z.number() }))
    .optional(),
  location: z.object({ latitude: z.number(), longitude: z.number() }).optional(),
  contact: z
    .object({
      phone_number: z.string(),
      first_name: z.string().default(""),
      user_id: z.number().optional(),
    })
    .optional(),
  business_connection_id: z.string().optional(),
});

export const tgUpdateSchema = z.object({
  update_id: z.number(),
  message: tgMessageSchema.optional(),
  business_message: tgMessageSchema.optional(),
});

export type TgUpdate = z.infer<typeof tgUpdateSchema>;
export type TgMessage = z.infer<typeof tgMessageSchema>;
