// The content Worker owns nothing. It forwards every request to the app's ContentEntrypoint,
// which only ever serves sandboxed tack files. Its value is the separate hostname.
interface Env {
  APP: Fetcher;
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return env.APP.fetch(request);
  },
};
