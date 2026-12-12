import type Owner from '@ember/owner';
import Router from '@ember/routing/router';
import RouterService from '@ember/routing/router-service';
import type RouteInfo from '@ember/routing/route-info';
import { external, externals, mount, route, routes } from '@ember/routing/map';

const router = new RouterService({} as Owner);

// The engine
const blog = routes({
  index: route('/'),
  author: route('/authors/:author_id', {
    post: route('/posts/:post_id'),
    posts: route({ all: route('') }),
  }),
  files: route({ path: '/files/*path' }),
  empty: route('/empty/:id', {}),
  home: external(),
  item: external('item_id'),
});

router.transitionTo();
router.transitionTo(blog.index);
router.transitionTo(blog.files, 'a/b');
router.transitionTo(blog.author.post, 1, 2);
router.transitionTo(blog.author.post, 2);
router.transitionTo(blog.author.post);
router.transitionTo(blog.author.index, 1);
router.transitionTo(blog.empty.index, 1);
router.transitionTo(blog.item, { id: 1 });
router.transitionTo(blog.home, { queryParams: { page: 1 } });
router.transitionTo(blog.author.post, 1, 2, { queryParams: { page: 1 } });
router.transitionTo({ queryParams: { page: 1 } });
router.replaceWith(blog.author.post, 1, 2);
router.urlFor(blog.author.post, 1, 2, { queryParams: { page: 1 } });
router.isActive(blog.author.post, 1);
router.refresh(blog.author.post);
declare const info: RouteInfo;
router.isWithin(info, blog.author);
router.isWithin(info.parent, 'author');

// Names
router.transitionTo('author.post', 1, 2);
router.transitionTo('/authors/1');
router.urlFor('author.post', 1, 2);
router.refresh('author.post');
router.transitionTo(router.currentRouteName, { queryParams: { page: 1 } });
// The current route with another model
router.transitionTo({ id: 1 });
// Arguments from somewhere else
declare const args: string[];
declare const anyArgs: any[];
router.transitionTo(...args);
router.replaceWith(...args, { queryParams: {} });
router.isActive(...anyArgs);
class Wrapped extends RouterService {
  transitionTo(...args: any[]) {
    return super.transitionTo(...args);
  }
}
new Wrapped({} as Owner).transitionTo(blog.author.post, 1, 2);

// @ts-expect-error too many models
router.transitionTo(blog.author.post, 1, 2, 3);
// @ts-expect-error too many models
router.urlFor(blog.author.post, 1, 2, 3);
// @ts-expect-error too many models
router.isActive(blog.author.post, 1, 2, 3);
// @ts-expect-error no dynamic segment
router.transitionTo(blog.home, 1);
// @ts-expect-error no such route
blog.author.nope;
// @ts-expect-error `all` has the URL of `posts`, so Ember adds no `index`
blog.author.posts.index;
// @ts-expect-error `post` has no routes inside it
blog.author.post.index;
// @ts-expect-error a map is not a route
router.transitionTo(blog);
// @ts-expect-error a definition is not a route
router.transitionTo(route('/x'));

// A path that TypeScript can't read allows any number of models.
declare const path: string;
router.transitionTo(routes({ dynamic: route(path) }).dynamic, 1, 2, 3);

// Options without a path don't change the segments.
const plain = routes({
  a: route({ resetNamespace: true }, { b: route('/:id') }),
  none: route({}),
  c: mount(routes({ d: route('/:id') }), { resetNamespace: true }),
});
router.transitionTo(plain.a.b, 1);
router.transitionTo(plain.none.index);
router.transitionTo(plain.c.d, 1);
// @ts-expect-error no dynamic segment
router.transitionTo(plain.a, 1);
// @ts-expect-error too many models
router.transitionTo(plain.a.b, 1, 2);
// @ts-expect-error too many models
router.transitionTo(plain.c.d, 1, 2);

// A child can be called `path`, like the option.
router.transitionTo(routes({ a: route({ path: route('/:id') }) }).a.path, 1);

// An engine that mounts another one
const shop = routes(
  {
    blog: mount(blog),
    cart: route('/carts/:cart_id'),
    ...externals(blog),
  },
  (shop) => ({ home: shop.home, item: shop.cart })
);
router.transitionTo(shop.blog.author.post, 1, 2);
router.transitionTo(shop.item, 1);

// The host
const app = routes(
  {
    org: route('/orgs/:org_id', {
      blog: mount(blog, { path: '/news' }),
      section: route('/:section_id', { second: mount(blog, { engine: 'blog' }) }),
    }),
    account: route(),
    thing: route('/items/:id'),
    shop: mount(shop, { resetNamespace: true }),
    legacy: mount({ path: '/legacy' }),
    old: mount(),
  },
  ({ account, thing }) => ({ home: account, item: thing })
);
router.transitionTo(app.org.blog, 1);
router.transitionTo(app.org.blog.author.post, 1, 2, 3);
router.transitionTo(app.org.section.second.author, 1, 2, 3);
router.transitionTo(app.shop.blog.author, 1);
router.transitionTo(app.legacy);
router.transitionTo(app.old);
// @ts-expect-error too many models
router.transitionTo(app.org.blog.author.post, 1, 2, 3, 4);
// @ts-expect-error an engine's external links are not routes of its mount
app.org.blog.home;
// @ts-expect-error nothing is known about the routes of this engine
app.legacy.index;

// @ts-expect-error the links are missing
routes({ blog: mount(blog) });
// @ts-expect-error the links are missing, and the mount is nested
routes({ a: route({ b: route('/:id', { blog: mount(blog) }) }) });
// @ts-expect-error `item` is missing
routes({ blog: mount(blog), a: route() }, ({ a }) => ({ home: a }));
routes({ blog: mount(blog), a: route() }, ({ a }) => ({
  home: a,
  // @ts-expect-error `item` needs a route with a dynamic segment
  item: a,
}));
routes({ blog: mount(blog), a: route('/:id') }, (map) => ({
  home: map.a,
  // @ts-expect-error no such route
  item: map.b,
}));
// @ts-expect-error there is nothing to link
routes({ a: route() }, () => ({}));
// Only `shop` is left, and it has its own links already.
routes({ blog: mount(blog, { links: { home: app.account, item: app.thing } }) });
// @ts-expect-error `item` is missing
mount(blog, { links: { home: app.account } });
// @ts-expect-error external links belong to the map itself, not to one of its routes
route({ home: external() });

Router.map(app);
Router.map(function () {
  this.route('account');
  this.mount('shop');
  this.mount('shop', { routes() {}, as: 'two', path: '/two' });
  this.mount('found-by-name', { links: { home: 'account' } });
  this.mount('blog', { routes: blog, links: { home: 'account', item: app.thing } });
  // @ts-expect-error nothing is linked
  this.mount('blog', { routes: blog });
  // @ts-expect-error `item` is missing
  this.mount('blog', { routes: blog, links: { home: 'account' } });
});
