import { z } from "zod";

export const LanguageSchema = z.enum(["cpp", "java", "python"]);
export type Language = z.infer<typeof LanguageSchema>;
