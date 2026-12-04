import type { FieldError } from "react-hook-form";

/**
 * The error for a field name such as `shippingAddress.street`. react-hook-form stores errors as a
 * nested object (`errors.shippingAddress.street`), so reading `errors["shippingAddress.street"]`
 * finds nothing and the message is silently lost.
 */
export function getNestedError(errors: Record<string, unknown>, path: string): FieldError | undefined {
  let current: unknown = errors;
  for (const part of path.split(".")) {
    if (current && typeof current === "object" && part in current) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return current as FieldError | undefined;
}
