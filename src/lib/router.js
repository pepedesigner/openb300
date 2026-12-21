export function createRouter() {
  const routes = [];

  function add(method, path, handler, options = {}) {
    const keys = [];
    const source = path.replace(/\/:([^/]+)/g, (_, key) => {
      keys.push(key);
      return '/([^/]+)';
    });
    routes.push({
      method,
      regex: new RegExp(`^${source}$`),
      keys,
      handler,
      auth: options.auth || null,
    });
  }

  function match(method, pathname) {
    for (const route of routes) {
      if (route.method !== method && !(method === 'HEAD' && route.method === 'GET')) continue;
      const matched = route.regex.exec(pathname);
      if (!matched) continue;
      const params = {};
      route.keys.forEach((key, index) => {
        params[key] = decodeURIComponent(matched[index + 1]);
      });
      return { route, params };
    }
    return null;
  }

  return {
    get: (path, handler, options) => add('GET', path, handler, options),
    post: (path, handler, options) => add('POST', path, handler, options),
    patch: (path, handler, options) => add('PATCH', path, handler, options),
    delete: (path, handler, options) => add('DELETE', path, handler, options),
    match,
    routes,
  };
}
