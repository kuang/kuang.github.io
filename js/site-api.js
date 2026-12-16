const localSite = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
const siteApiOrigin = localSite ? "" : "https://kuanggithubio-production.up.railway.app";
