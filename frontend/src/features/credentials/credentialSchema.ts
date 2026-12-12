import { z } from "zod";

const MAX_NAME_LENGTH = 100;
const MAX_SITE_URL_LENGTH = 2048;
const MAX_USERNAME_LENGTH = 255;
const MAX_PASSWORD_LENGTH = 1024;

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

const baseFieldsSchema = {
  name: z
    .string()
    .trim()
    .min(1, "Enter a credential name")
    .max(MAX_NAME_LENGTH, `Name must be ${MAX_NAME_LENGTH} characters or fewer`),
  site_url: z
    .string()
    .trim()
    .min(1, "Enter a site URL")
    .max(MAX_SITE_URL_LENGTH, "Site URL is too long")
    .refine(isValidHttpUrl, "Enter a valid http:// or https:// URL"),
  username: z
    .string()
    .trim()
    .min(1, "Enter a username")
    .max(MAX_USERNAME_LENGTH, `Username must be ${MAX_USERNAME_LENGTH} characters or fewer`),
};

export const createCredentialSchema = z.object({
  ...baseFieldsSchema,
  password: z
    .string()
    .min(1, "Enter a password")
    .max(MAX_PASSWORD_LENGTH, "Password is too long"),
  clear_session: z.boolean(),
});

export const editCredentialSchema = z.object({
  ...baseFieldsSchema,
  password: z.string().max(MAX_PASSWORD_LENGTH, "Password is too long"),
  clear_session: z.boolean(),
});

export type CredentialFormValues = z.infer<typeof createCredentialSchema>;
