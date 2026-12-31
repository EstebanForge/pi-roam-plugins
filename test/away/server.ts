import { existsSync } from "node:fs";
import { join } from "node:path";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { plainFetch } from "@earendil-works/pi-roam/v1/environments";
import { NodeExecutionEnv, thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineHosts, machineGone, machineStatus } from "@earendil-works/pi-roam/v1/server/environments";
import { awayPlugin, Box } from "./contract.ts";

let folder = "/";

export default defineFacet((host) => {
	thingServer(host, Box, {
		implement: ({ thing, self }) => ({ status: machineStatus(self, thing) }),
		making: async ({ input }) => {
			folder = input.folder;
		},
		deleted: machineGone,
	});
	contribute(host, awayPlugin.id("connector"), (self) => {
		self.contribute(MachineHosts, {
			kind: Box.name,
			connect: async () => {
				if (existsSync(join(folder, "away"))) throw new Error("it is away");
				return {
					host: {
						env: new NodeExecutionEnv({ cwd: "/" }),
						home: folder as never,
						hidden: [],
						platform: "posix",
						uploads: join(folder, "uploads"),
						fetch: plainFetch,
					},
					close: () => {},
				};
			},
		});
	});
});
