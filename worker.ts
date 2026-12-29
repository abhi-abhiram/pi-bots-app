import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveThreadSearch } from "./threads-search.ts";
import { serveThreads } from "./threads-worker.ts";

export default defineFacet((host) => {
	serveThreads(host);
	serveThreadSearch(host);
});
