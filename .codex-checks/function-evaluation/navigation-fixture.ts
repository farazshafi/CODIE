// Next routing is external to this browser layout regression.
export const useParams = () => ({ id: window.__fixture.id });
export const useRouter = () => ({ push: (href: string) => { window.location.href = href; }, replace: (href: string) => { window.location.href = href; }, refresh: () => {} });
