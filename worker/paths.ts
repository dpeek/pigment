import { appHost, basePath, legacyHost, legacyPath } from "../src/base-path.ts";

// Keep existing HTTP clients and connected editors on their original URLs.
// Match both mounts against the same routes and return links on the caller's mount.
export function mount(url: URL) {
  return url.hostname === legacyHost ? legacyPath : basePath;
}

export function appPath(url: URL) {
  return basePath + url.pathname.slice(mount(url).length);
}

function redirectToApp(url: URL, path: string) {
  const target = new URL(
    url.hostname === legacyHost ? "https://" + appHost : url.origin,
  );
  target.pathname = path || "/";
  target.search = url.search;
  return new Response(null, {
    status: 308,
    headers: {
      Location: target.href,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      Vary: "Accept",
    },
  });
}

// Recent links live only in browser storage on the old origin. Serve the
// gallery there on explicit request so each link can be reopened individually.
async function recentPage(assets: Fetcher, url: URL) {
  const html = await assets.fetch(new URL("/", url));
  return new HTMLRewriter()
    .on("script[src], link[href]", {
      element(element) {
        const key = element.tagName === "script" ? "src" : "href";
        const path = element.getAttribute(key);
        if (path?.startsWith("/")) element.setAttribute(key, legacyPath + path);
      },
    })
    .transform(html);
}

export function legacyRequest(request: Request, url: URL, assets: Fetcher) {
  // The route also matches unrelated paths like /pigmentation.
  if (url.pathname !== legacyPath && !url.pathname.startsWith(legacyPath + "/"))
    return url.hostname === legacyHost ? fetch(request) : undefined;
  const path = url.pathname.slice(legacyPath.length);
  // Old development links stay on their own origin, including private board links.
  if (url.hostname !== legacyHost) return redirectToApp(url, path);
  if (request.method !== "GET" && request.method !== "HEAD") return;
  if (path === "/" && url.search === "?recent") return recentPage(assets, url);
  if (/^\/(assets|fonts)\//.test(path)) {
    url.pathname = path;
    return assets.fetch(new Request(url, request));
  }
  if (
    request.method === "GET" &&
    /^\/(api|b|gallery)\//.test(path) &&
    !wantsHtml(request, url)
  )
    return;
  return redirectToApp(url, path);
}

export function isLinkPreview(request: Request) {
  return /Slackbot|Discordbot|Twitterbot|facebookexternalhit|Facebot|LinkedInBot|WhatsApp|TelegramBot|SkypeUriPreview|iMessageBot|Pinterestbot|TeamsBot/i.test(
    request.headers.get("User-Agent") ?? "",
  );
}

export function wantsHtml(request: Request, url: URL) {
  const accept = request.headers.get("accept");
  return (
    url.searchParams.get("format") !== "json" &&
    !accept?.includes("application/json") &&
    (accept?.includes("text/html") ||
      (!url.searchParams.has("view") &&
        (isLinkPreview(request) ||
          /^\d+$/.test(url.searchParams.get("v") ?? ""))))
  );
}
