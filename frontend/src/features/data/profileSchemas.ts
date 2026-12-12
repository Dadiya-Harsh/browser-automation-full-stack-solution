import { z } from "zod";

import { MAX_PROFILE_NAME_LENGTH, editableFieldsToData } from "./profileConstants";

export const editableFieldSchema = z.object({
  id: z.string(),
  key: z.string(),
  kind: z.enum(["text", "array", "object"]),
  textValue: z.string(),
  arrayValue: z.array(z.string()),
  originalValueType: z.enum(["string", "number", "boolean", "null", "object"]).optional(),
  originalObjectValue: z.record(z.string(), z.unknown()).optional(),
  confidence: z.enum(["high", "medium", "low", "none"]).optional(),
});

export const profileFormSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Enter a profile name.")
      .max(
        MAX_PROFILE_NAME_LENGTH,
        `Profile name must be ${MAX_PROFILE_NAME_LENGTH} characters or fewer.`,
      ),
    type: z.enum(["candidate", "vendor", "invoice", "custom"]),
    fields: z.array(editableFieldSchema),
  })
  .superRefine((values, ctx) => {
    const parsed = editableFieldsToData(values.fields);
    if (parsed.error) {
      ctx.addIssue({ code: "custom", path: ["fields"], message: parsed.error });
    }
  });

export type ProfileFormValues = z.infer<typeof profileFormSchema>;

export const reviewFormSchema = z
  .object({
    profileName: z
      .string()
      .trim()
      .min(1, "Profile name is required.")
      .max(
        MAX_PROFILE_NAME_LENGTH,
        `Profile name must be ${MAX_PROFILE_NAME_LENGTH} characters or fewer.`,
      ),
    profileType: z.enum(["candidate", "vendor", "invoice", "custom"]),
    attachOriginalFile: z.boolean(),
    fileKey: z.string(),
    fields: z.array(editableFieldSchema),
  })
  .superRefine((values, ctx) => {
    const parsed = editableFieldsToData(values.fields);
    if (parsed.error) {
      ctx.addIssue({ code: "custom", path: ["fields"], message: parsed.error });
    }
    if (values.attachOriginalFile && !values.fileKey.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["fileKey"],
        message: "Enter a file key (for example, resume) or uncheck attach file.",
      });
    }
  });

export type ReviewFormValues = z.infer<typeof reviewFormSchema>;
