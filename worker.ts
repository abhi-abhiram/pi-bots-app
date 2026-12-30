import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveCopySide } from "./copies-worker.ts";
import { serveFreshStarter } from "./fresh-worker.ts";
import { serveThreadSearch } from "./threads-search.ts";
import { serveThreads } from "./threads-worker.ts";

export default defineFacet((host) => {
	serveCopySide(host);
	serveFreshStarter(host);
	serveThreads(host);
	serveThreadSearch(host);
});
