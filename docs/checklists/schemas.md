# asSchema, jsonSchema, zodSchema (one file: they share provider-utils/src/schema.ts)
Comparison: `testSchemaAudit` in parity/schema-audit.mjs (251 case groups of random and fixed Zod schemas: JSON Schema text and, per value, accept/refuse + parsed value) unless named.
- [match] zodSchema: draft-7 input schema of every Zod type a Shape can express, key order included
- [match] additionalProperties:false closing of nested objects (addAdditionalPropertiesToJsonSchema)
- [match] parse: unknown fields dropped/refused/kept, defaults, prefault, catch, readonly, optional, nullable
- [match] string checks (UTF-16 length, regex, starts/ends/includes, trim, formats incl. datetime options), number checks (gt/gte/lt/lte/multipleOf, int)
- [match] tuple, record (exact, partial, loose), union, xor, discriminated union, intersection
- [match] recursion ($ref "#", definitions), ids through meta, refused duplicate IDs
- [match] refused definitions (crossed limits, bad patterns, bad format options)
- [match] asSchema(undefined): empty object schema — testStructuredGaps / tools without schema
- [match] jsonSchema without validator: value passes unchanged — testOutput, testStructuredGaps (object_schema, array_schema)
- [reason] jsonSchema with `validate`, refine/transform/overwrite, coerce of JS types, Zod issue text, lazySchema and Standard Schema vendors: JavaScript functions; the application runs its own check after parse
- [reason] useReferences by object identity: values have no identity in Blood; meta({id}) gives the same output
- [reason] \p{…} classes other than the two Zod itself uses: a pattern with them is refused, never misread
