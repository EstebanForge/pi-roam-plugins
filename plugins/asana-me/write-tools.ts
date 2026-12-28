// The Asana write tools that get a transcript result card with the task URL. Kept apart from gate.ts so the web facet
// can name them without loading the worker side.

export const RESULT_TOOLS: readonly string[] = [
	"asana_add_comment",
	"asana_update_comment",
	"asana_create_tasks",
	"asana_update_tasks",
	"asana_set_custom_fields",
];
