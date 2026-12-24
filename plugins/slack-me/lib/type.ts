// A small stand-in for the TypeBox builders the pi-me tool schemas use: the same JSON Schema, no dependency on typebox.
// `Static<T>` is only a compile-time annotation in the ported tool files; the runtime schema is what Pi Roam validates.

// biome-ignore lint/suspicious/noExplicitAny: the ported tools type their params with `Static<typeof Params>`.
export type Static<T> = any;

const OPTIONAL = Symbol("optional");

type Options = Record<string, unknown>;
type Schema = { readonly [OPTIONAL]?: boolean; readonly [key: string]: unknown };

export const Type = {
	String: (options: Options = {}): Schema => ({ type: "string", ...options }),
	Number: (options: Options = {}): Schema => ({ type: "number", ...options }),
	Integer: (options: Options = {}): Schema => ({ type: "integer", ...options }),
	Boolean: (options: Options = {}): Schema => ({ type: "boolean", ...options }),
	Null: (options: Options = {}): Schema => ({ type: "null", ...options }),
	Any: (options: Options = {}): Schema => ({ ...options }),
	Literal: (value: unknown, options: Options = {}): Schema => ({ const: value, ...options }),
	Array: (items: Schema, options: Options = {}): Schema => ({ type: "array", items, ...options }),
	Optional: (schema: Schema): Schema => ({ ...schema, [OPTIONAL]: true }),
	Object: (properties: Record<string, Schema>, options: Options = {}): Schema => ({
		type: "object",
		properties,
		required: Object.entries(properties)
			.filter(([, schema]) => schema[OPTIONAL] !== true)
			.map(([key]) => key),
		...options,
	}),
	Union: (schemas: readonly Schema[], options: Options = {}): Schema => ({ anyOf: [...schemas], ...options }),
	Record: (_key: Schema, value: Schema, options: Options = {}): Schema => ({
		type: "object",
		additionalProperties: value,
		...options,
	}),
};
