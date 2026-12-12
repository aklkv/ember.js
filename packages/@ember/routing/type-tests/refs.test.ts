import type Owner from '@ember/owner';
import Router from '@ember/routing/router';
import RouterService from '@ember/routing/router-service';
import { externalRouteRef, mountRef, routeIn, routeRef } from '@ember/routing/refs';

const router = new RouterService({} as Owner);

// The engine
const index = routeRef('index', { path: '/' });
const author = routeRef('author', { path: '/authors/:author_id' });
const post = routeRef('post', { path: '/posts/:post_id', parent: author });
const files = routeRef('files', { path: '/files/*path', resetNamespace: true });
const home = externalRouteRef();
const item = externalRouteRef(['item_id']);

router.transitionTo(index);
router.transitionTo(files, 'a/b');
router.transitionTo(post, 1, 2);
router.transitionTo(post, 2);
router.transitionTo(post);
router.transitionTo(item, { id: 1 });
router.transitionTo(home, { queryParams: { page: 1 } });
router.transitionTo(post, 1, 2, { queryParams: { page: 1 } });
router.replaceWith(post, 1, 2);
router.urlFor(post, 1, 2, { queryParams: { page: 1 } });
router.isActive(post, 1);
router.refresh(post);

// @ts-expect-error too many models
router.transitionTo(post, 1, 2, 3);
// @ts-expect-error too many models
router.urlFor(post, 1, 2, 3);
// @ts-expect-error too many models
router.isActive(post, 1, 2, 3);
// @ts-expect-error no dynamic segment
router.transitionTo(home, 1);
// @ts-expect-error an external reference can't be a parent
routeRef('nope', { parent: home });

// A path that TypeScript can't read allows any number of models.
declare const path: string;
router.transitionTo(routeRef('dynamic', { path }), 1, 2, 3);

// The host
const org = routeRef('org', { path: '/orgs/:org_id' });
const account = routeRef('account');
const hostItem = routeRef('item', { path: '/items/:id' });
const nested = routeRef('nested', { path: '/:a/x/:b' });
const orgBlog = mountRef('blog', { parent: org });

router.transitionTo(orgBlog, 1);
router.transitionTo(routeIn(orgBlog, post), 1, 2, 3);
router.transitionTo(routeIn(orgBlog, routeIn(mountRef('comments'), item2())), 1, 2);
// @ts-expect-error too many models
router.transitionTo(routeIn(orgBlog, post), 1, 2, 3, 4);
// @ts-expect-error `account` is a route, not a mount
routeIn(account, post);
// @ts-expect-error an external reference has no route inside a mount
routeIn(orgBlog, home);

function item2() {
  return routeRef('item', { path: '/:item_id' });
}

const blog = { routes() {}, externalRoutes: { home, item } };
const shop = { routes() {} };

Router.map(function () {
  this.route(account);
  this.route(account, { resetNamespace: true });
  this.route(author, function () {
    this.route(post);
  });
  // @ts-expect-error an external reference is not a route
  this.route(home);
  // @ts-expect-error a mount is not a route
  this.route(orgBlog);
  // @ts-expect-error a route is not a mount
  this.mount('shop', { ...shop, as: account });
  // @ts-expect-error `account` is not an external reference
  this.mount('shop', { ...shop, externalRoutes: { home: account }, bind: { home: account } });
  // @ts-expect-error the reference has the path already
  this.route(account, { path: '/over' });

  this.mount('shop', shop);
  this.mount('shop', { ...shop, as: 'two', path: '/two' });
  this.mount('blog', { ...blog, bind: { home: account, item: hostItem } });
  this.mount('blog', { ...blog, as: orgBlog, bind: { home: account, item: nested } });
  this.mount('blog', { ...blog, bind: { home, item: routeIn(orgBlog, post) } });
  // @ts-expect-error nothing is bound
  this.mount('blog', blog);
  // @ts-expect-error `item` is not bound
  this.mount('blog', { ...blog, bind: { home: account } });
  // @ts-expect-error `item` needs a route with a dynamic segment
  this.mount('blog', { ...blog, bind: { home: account, item: account } });
  // @ts-expect-error unknown external route
  this.mount('blog', { ...blog, bind: { home: account, item: hostItem, nope: account } });
});
