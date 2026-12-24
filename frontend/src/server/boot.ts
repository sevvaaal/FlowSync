// Starts the Python backend with Pyodide. Used by the web worker and by the test in Node.
export const PYODIDE_VERSION = "314.0.8";
const PYJWT = "pyjwt==2.15.1"; // the only package that Pyodide does not ship

export type Backend = {
  request(method: string, path: string, token: string | null, body: string | null): Promise<string>;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function boot(
  pyodide: any,
  sources: Record<string, string>,
  onChange: () => void,
  realMaps: boolean,
): Promise<Backend> {
  await pyodide.loadPackage(["fastapi", "sqlalchemy", "bcrypt", "micropip"], { messageCallback: () => {} });
  await pyodide.pyimport("micropip").install(PYJWT);
  pyodide.FS.mkdirTree("/flowsync/backend/app");
  for (const [name, text] of Object.entries(sources)) pyodide.FS.writeFile(`/flowsync/backend/app/${name}`, text);
  pyodide.runPython("import sys; sys.path.insert(0, '/flowsync/backend')");
  return pyodide.pyimport("app.browser").Server(onChange, realMaps);
}
