import { DEBUG } from '@glimmer/env';
import { module, test } from 'qunit';
import { setupApplicationTest, setupRenderingTest } from 'ember-qunit';
import { click, find, render, visit, waitUntil } from '@ember/test-helpers';

import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import Controller from '@ember/controller';
import Engine, { getEngineParent } from '@ember/engine';
import Router from '@ember/routing/router';
import { external, externals, mount, route, routes } from '@ember/routing/map';
import { LinkTo } from '@ember/routing';
import Route from '@ember/routing/route';
import Service, { service } from '@ember/service';
import { array, hash } from '@ember/helper';
import { precompileTemplate } from '@ember/template-compilation';

const comments = routes({
  thread: route('/threads/:thread_id'),
  up: external(),
});

const blog = routes(
  {
    index: route('/'),
    post: route('/posts/:post_id'),
    comments: mount(comments),
    home: external(),
    author: external('author_id'),
  },
  (blog) => ({ up: blog.home })
);

// Mounts `blog` twice.
const app = routes(
  {
    index: route('/'),
    about: route(),
    author: route('/authors/:author_id', {
      book: route('/books/:book_id'),
    }),
    blog: mount(blog),
    org: route('/orgs/:org_id', {
      'team-blog': mount(blog, { engine: 'blog', path: '/news' }),
    }),
  },
  ({ index, author }) => ({ home: index, author })
);

// A component that the host and the engine both use.
const Crumb = <template>
  <LinkTo id={{@id}} @route={{@to}}>crumb</LinkTo>
</template>;

module('Route maps', function (hooks) {
  setupApplicationTest(hooks);

  let owners;

  class Owned extends Component {
    @service router;

    constructor(owner, args) {
      super(owner, args);
      owners[owner.mountPoint ?? 'application'] = { owner, router: this.router };
    }
  }

  hooks.beforeEach(function () {
    owners = {};
    this.owner.register('engine:blog', BlogEngine);
  });

  function map(owner, callback) {
    class TestRouter extends Router {
      location = 'none';
    }
    TestRouter.map(callback);
    owner.register('router:main', TestRouter);
  }

  let hrefOf = (selector) => find(selector).getAttribute('href');

  class CommentsEngine extends Engine {
    modules = {
      './templates/application.js': class extends Owned {
        <template>
          <LinkTo id='thread' @route={{comments.thread}} @model='t2'>thread</LinkTo>
          <LinkTo id='up' @route={{comments.up}}>up</LinkTo>
          {{outlet}}
        </template>
      },
    };
  }

  class BlogEngine extends Engine {
    modules = {
      './engines/comments.js': CommentsEngine,
      './templates/application.js': class extends Owned {
        <template>
          <LinkTo id='root' @route={{blog.index}}>blog</LinkTo>
          <LinkTo
            id='post'
            @route={{blog.post}}
            @model='p2'
            @current-when={{array blog.post blog.comments.thread}}
          >post</LinkTo>
          <LinkTo id='home' @route={{blog.home}}>home</LinkTo>
          <Crumb @id='engine-crumb' @to={{blog.home}} />
          <LinkTo id='author' @route={{blog.author}} @model='a1'>author</LinkTo>
          {{outlet}}
        </template>
      },
    };
  }

  test('the host links to its own routes', async function (assert) {
    this.owner.register(
      'template:application',
      <template>
        <LinkTo id='about' @route={{app.about}}>about</LinkTo>
        <LinkTo
          id='book'
          @route={{app.author.book}}
          @models={{array 'a1' 'b1'}}
          @query={{hash q=1}}
        >book</LinkTo>
        <LinkTo id='string' @route='author.book' @models={{array 'a1' 'b1'}}>book</LinkTo>
        {{outlet}}
      </template>
    );
    map(this.owner, app);

    await visit('/');
    assert.strictEqual(hrefOf('#about'), '/about');
    assert.strictEqual(hrefOf('#book'), '/authors/a1/books/b1?q=1');
    assert.strictEqual(hrefOf('#string'), '/authors/a1/books/b1', 'names still work');

    await click('#about');
    assert.strictEqual(this.owner.lookup('service:router').currentURL, '/about');
    assert.dom('#about').hasClass('active');
    assert.dom('#book').doesNotHaveClass('active');
  });

  test('each mount of an engine resolves its own routes and bindings', async function (assert) {
    map(this.owner, app);

    await visit('/blog/posts/p1');
    assert.strictEqual(hrefOf('#root'), '/blog');
    assert.strictEqual(hrefOf('#post'), '/blog/posts/p2');
    assert.strictEqual(hrefOf('#home'), '/');
    assert.strictEqual(hrefOf('#author'), '/authors/a1');
    assert.dom('#post').hasClass('active', '`@current-when` takes references');

    await visit('/orgs/o1/news/posts/p1');
    assert.strictEqual(hrefOf('#root'), '/orgs/o1/news');
    assert.strictEqual(hrefOf('#post'), '/orgs/o1/news/posts/p2');
    assert.strictEqual(hrefOf('#home'), '/');
    assert.strictEqual(hrefOf('#author'), '/authors/a1');

    await click('#home');
    assert.strictEqual(this.owner.lookup('service:router').currentURL, '/');
  });

  test('a nested engine can pass a link up to the host', async function (assert) {
    map(this.owner, app);

    await visit('/blog/comments/threads/t1');
    assert.strictEqual(hrefOf('#thread'), '/blog/comments/threads/t2');
    assert.strictEqual(hrefOf('#up'), '/');
    assert.dom('#post').hasClass('active', '`@current-when` sees a route of the nested engine');

    await visit('/orgs/o1/news/comments/threads/t1');
    assert.strictEqual(hrefOf('#thread'), '/orgs/o1/news/comments/threads/t2');
    assert.strictEqual(hrefOf('#up'), '/');
  });

  test("an engine's own router service resolves references from its mount", async function (assert) {
    map(this.owner, app);
    let host = this.owner.lookup('service:router');

    await visit('/blog/posts/p1');
    let { router } = owners.blog;
    assert.notStrictEqual(router, host);
    assert.strictEqual(router.urlFor(blog.post, 'p3'), '/blog/posts/p3');
    assert.strictEqual(router.urlFor(blog.author, 'a1'), '/authors/a1');
    assert.true(router.isActive(blog.post, 'p1'));
    assert.false(router.isActive(blog.post, 'p9'));

    await router.transitionTo(blog.post, 'p4');
    assert.strictEqual(host.currentURL, '/blog/posts/p4');
    await router.refresh(blog.post);
    await router.replaceWith(blog.author, 'a7');
    assert.strictEqual(host.currentURL, '/authors/a7');
    await router.transitionTo('/about');
    assert.strictEqual(host.currentURL, '/about', 'URLs work');

    await visit('/orgs/o1/news');
    await owners['org.team-blog'].router.transitionTo(blog.post, 'p5');
    assert.strictEqual(host.currentURL, '/orgs/o1/news/posts/p5');
  });

  test("route events fire on an engine's router service", async function (assert) {
    map(this.owner, app);
    await visit('/blog');
    let events = [];
    owners.blog.router.on('routeWillChange', (t) => events.push(`will ${t.to.name}`));
    owners.blog.router.on('routeDidChange', (t) => events.push(`did ${t.to.name}`));

    await visit('/about');
    assert.deepEqual(events, ['will about', 'did about']);
  });

  test('the host links to a mount, and to a route inside it', async function (assert) {
    this.owner.register(
      'template:application',
      <template>
        <LinkTo id='mount' @route={{app.blog}}>blog</LinkTo>
        <LinkTo id='team-mount' @route={{app.org.team-blog}} @model='o1'>team blog</LinkTo>
        <LinkTo id='into' @route={{app.blog.post}} @model='p1'>post</LinkTo>
        <LinkTo id='team-into' @route={{app.org.team-blog.post}} @models={{array 'o1' 'p1'}}>team
          post</LinkTo>
        <LinkTo
          id='deep'
          @route={{app.org.team-blog.comments.thread}}
          @models={{array 'o1' 't1'}}
        >thread</LinkTo>
        <Crumb @id='host-crumb' @to={{app.index}} />
        {{outlet}}
      </template>
    );
    map(this.owner, app);

    await visit('/');
    assert.strictEqual(hrefOf('#mount'), '/blog');
    assert.strictEqual(hrefOf('#team-mount'), '/orgs/o1/news');
    assert.strictEqual(hrefOf('#into'), '/blog/posts/p1');
    assert.strictEqual(hrefOf('#team-into'), '/orgs/o1/news/posts/p1');
    assert.strictEqual(hrefOf('#deep'), '/orgs/o1/news/comments/threads/t1');

    await visit('/orgs/o1/news/posts/p9');
    assert.dom('#team-mount').hasClass('active', 'a mount is active anywhere inside it');
    assert.dom('#mount').doesNotHaveClass('active');
    assert.dom('#team-into').doesNotHaveClass('active');
    assert.strictEqual(hrefOf('#host-crumb'), '/');
    assert.strictEqual(
      hrefOf('#engine-crumb'),
      '/',
      'a shared component takes the reference from whoever renders it'
    );
  });

  test("query params on an engine's controller work through references", async function (assert) {
    class IndexController extends Controller {
      queryParams = ['sort'];
      @tracked sort = 'new';
    }
    this.owner.register(
      'engine:blog',
      class extends Engine {
        modules = {
          './controllers/index.js': IndexController,
          './templates/application.js': class extends Owned {
            <template>
              <LinkTo id='old' @route={{blog.index}} @query={{hash sort='old'}}>old</LinkTo>
              <LinkTo id='default' @route={{blog.index}} @query={{hash sort='new'}}>new</LinkTo>
              <LinkTo id='sticky' @route={{blog.index}}>blog</LinkTo>
              {{outlet}}
            </template>
          },
          './templates/index.js': <template>
            <p id='sort'>{{@controller.sort}}</p>
          </template>,
        };
      }
    );
    this.owner.register(
      'template:application',
      <template>
        <LinkTo id='into' @route={{app.blog.index}} @query={{hash sort='top'}}>in</LinkTo>
        {{outlet}}
      </template>
    );
    map(this.owner, app);
    let host = this.owner.lookup('service:router');

    await visit('/');
    assert.strictEqual(hrefOf('#into'), '/blog?sort=top');

    await visit('/blog');
    assert.dom('#sort').hasText('new');
    assert.strictEqual(hrefOf('#old'), '/blog?sort=old');
    assert.strictEqual(hrefOf('#default'), '/blog', 'a default value is left out');

    await click('#old');
    assert.strictEqual(host.currentURL, '/blog?sort=old');
    assert.dom('#sort').hasText('old');
    assert.dom('#old').hasClass('active');
    assert.dom('#default').doesNotHaveClass('active');
    assert.strictEqual(hrefOf('#sticky'), '/blog?sort=old', 'a link keeps the sticky value');

    await visit('/about');
    await owners.blog.router.transitionTo(blog.index);
    assert.strictEqual(host.currentURL, '/blog?sort=old', 'the value is sticky');

    await visit('/orgs/o1/news');
    assert.dom('#sort').hasText('new', 'the other mount has its own value');
    assert.strictEqual(hrefOf('#sticky'), '/orgs/o1/news');

    let { router } = owners['org.team-blog'];
    await router.transitionTo(blog.index, { queryParams: { sort: 'old' } });
    assert.strictEqual(host.currentURL, '/orgs/o1/news?sort=old');
    assert.true(router.isActive(blog.index, { queryParams: { sort: 'old' } }));
    assert.false(router.isActive(blog.index, { queryParams: { sort: 'new' } }));
  });

  test('a link can go to a sibling engine, or differ per mount', async function (assert) {
    let users = routes({ profile: route('/:user_id') });
    this.owner.register(
      'engine:users',
      class extends Engine {
        modules = {};
      }
    );
    let app = routes(
      {
        index: route('/'),
        users: mount(users),
        blog: mount(blog),
        about: route(),
        second: mount(blog, {
          engine: 'blog',
          links: { home: 'about', author: 'users.profile' },
        }),
      },
      ({ index, users }) => ({ home: index, author: users.profile })
    );
    map(this.owner, app);

    await visit('/blog');
    assert.strictEqual(hrefOf('#author'), '/users/a1');
    assert.strictEqual(hrefOf('#home'), '/');
    await visit('/second');
    assert.strictEqual(hrefOf('#author'), '/users/a1');
    assert.strictEqual(hrefOf('#home'), '/about');
  });

  test('a link without a model takes it from the URL', async function (assert) {
    map(
      this.owner,
      routes(
        {
          author: route('/authors/:author_id'),
          org: route('/orgs/:org_id', { blog: mount(blog) }),
        },
        ({ org, author }) => ({ home: org, author })
      )
    );

    await visit('/orgs/o1/blog/comments');
    assert.strictEqual(hrefOf('#home'), '/orgs/o1');
    assert.strictEqual(hrefOf('#up'), '/orgs/o1', 'also when an engine passes the link on');
  });

  test("an engine's router service takes and gives the names of the engine", async function (assert) {
    map(this.owner, app);
    let host = this.owner.lookup('service:router');

    for (let [url, mountPoint] of [
      ['/blog', 'blog'],
      ['/orgs/o1/news', 'org.team-blog'],
    ]) {
      await visit(`${url}/posts/p1`);
      let { router } = owners[mountPoint];
      assert.strictEqual(router.currentRouteName, 'post');
      assert.strictEqual(host.currentRouteName, `${mountPoint}.post`);
      assert.strictEqual(router.urlFor('post', 'p3'), `${url}/posts/p3`);
      assert.strictEqual(router.urlFor(router.currentRouteName, 'p3'), `${url}/posts/p3`);
      assert.strictEqual(router.urlFor('application'), url);
      assert.strictEqual(router.urlFor('comments.thread', 't1'), `${url}/comments/threads/t1`);
      assert.true(router.isActive('post', 'p1'));
      assert.false(router.isActive('index'));

      await router.transitionTo('post', 'p4');
      assert.strictEqual(host.currentURL, `${url}/posts/p4`);
      await router.replaceWith(blog.index);
      assert.strictEqual(router.currentRouteName, 'index', 'references and names mix');

      await visit('/about');
      assert.strictEqual(router.currentRouteName, null, 'the host has no name in the engine');
    }
  });

  test("an engine's router service names the substates of its mount", async function (assert) {
    let router;
    let finish;
    this.owner.register(
      'engine:blog',
      class extends BlogEngine {
        modules = {
          './routes/application.js': class extends Route {
            @service router;
            model() {
              router = this.router;
              return new Promise((resolve) => (finish = resolve));
            }
          },
          './templates/application-loading.js': <template>loading</template>,
        };
      }
    );
    map(this.owner, app);
    await visit('/');
    let host = this.owner.lookup('service:router');

    let transition = host.transitionTo(app.org['team-blog'], 'o1');
    await waitUntil(() => host.currentRouteName === 'org.team-blog_loading');
    assert.strictEqual(router.currentRouteName, 'application_loading');
    assert.true(router.isWithin(host.currentRoute, router.currentRouteName));

    finish();
    await transition;
    assert.strictEqual(router.currentRouteName, 'index');
  });

  test('the router service of an engine without routes', async function (assert) {
    class Widget extends Engine {
      modules = { './templates/application.js': Owned };
    }
    this.owner.register('engine:widget', Widget);
    // `mount` is imported here, so this can't be a `<template>`.
    this.owner.register('template:application', precompileTemplate("{{mount 'widget'}}"));
    map(this.owner, app);

    await visit('/about');
    let { router } = owners.application;
    assert.notStrictEqual(router, this.owner.lookup('service:router'));
    assert.strictEqual(router.currentURL, '/about');
    assert.strictEqual(router.currentRouteName, null, 'the route is not one of the engine');
    assert.throws(() => router.urlFor('about'), /This engine has no routes/);
    assert.throws(() => router.refresh(), /This engine has no routes/);
    await router.transitionTo('/blog');
    assert.strictEqual(router.currentURL, '/blog');
  });

  test("an engine's own router service wins over the one from Ember", async function (assert) {
    class Custom extends Service {}
    this.owner.register(
      'engine:blog',
      class extends BlogEngine {
        modules = {
          './services/router.js': Custom,
          './templates/application.js': Owned,
        };
      }
    );
    map(this.owner, app);
    await visit('/blog');
    assert.true(owners.blog.router instanceof Custom);
  });

  test('a typo in a map gives a missing route', async function (assert) {
    this.owner.register(
      'template:application',
      <template>
        <LinkTo id='typo' @route={{app.abuot}}>about</LinkTo>
      </template>
    );
    map(this.owner, app);
    let host = this.owner.lookup('service:router');

    await visit('/about');
    assert.strictEqual(hrefOf('#typo'), '#', 'like any missing `@route`');
    assert.throws(
      () => host.transitionTo(app.abuot),
      /More context objects were passed than there are dynamic segments for the route: about/,
      'it counts as a model for the current route'
    );
    assert.throws(() => host.urlFor(app.abuot), /There is no route named undefined/);
  });

  test('mounts with `resetNamespace`', async function (assert) {
    let outer = routes(
      { comments: mount(comments, { resetNamespace: true }), list: route() },
      ({ list }) => ({ up: list })
    );
    this.owner.register(
      'engine:outer',
      class extends Engine {
        modules = { './engines/comments.js': CommentsEngine };
      }
    );
    let app = routes({
      area: route({ outer: mount(outer, { resetNamespace: true }) }),
    });
    map(this.owner, app);

    let host = this.owner.lookup('service:router');
    await visit('/area/outer/comments/threads/t1');
    assert.strictEqual(host.currentRouteName, 'comments.thread');
    assert.strictEqual(hrefOf('#thread'), '/area/outer/comments/threads/t2');
    assert.strictEqual(hrefOf('#up'), '/area/outer/list');
    assert.strictEqual(
      host.urlFor(app.area.outer.comments.thread, 't3'),
      '/area/outer/comments/threads/t3'
    );
    await owners.comments.router.transitionTo('thread', 't4');
    assert.strictEqual(host.currentURL, '/area/outer/comments/threads/t4');
  });

  test('options of a route without a value', async function (assert) {
    map(
      this.owner,
      routes({ a: route({ path: undefined }), b: route({ path: undefined }, { c: route() }) })
    );
    let host = this.owner.lookup('service:router');
    assert.strictEqual(host.urlFor('a'), '/a');
    assert.strictEqual(host.urlFor('b.c'), '/b/c');
  });

  test("`refresh` on an engine's router service refreshes the engine", async function (assert) {
    let loads = [];
    let loading = (name) =>
      class extends Route {
        model() {
          loads.push(name);
        }
      };
    this.owner.register('route:application', loading('host'));
    this.owner.register(
      'engine:blog',
      class extends BlogEngine {
        modules = {
          './templates/application.js': Owned,
          './routes/application.js': loading('blog'),
          './routes/post.js': loading('post'),
        };
      }
    );
    map(this.owner, app);
    await visit('/blog/posts/p1');
    assert.deepEqual(loads, ['host', 'blog', 'post']);

    loads.length = 0;
    await owners.blog.router.refresh();
    assert.deepEqual(loads, ['blog', 'post']);

    loads.length = 0;
    await owners.blog.router.refresh('post');
    await owners.blog.router.refresh(blog.post);
    assert.deepEqual(loads, ['post', 'post']);

    loads.length = 0;
    await this.owner.lookup('service:router').refresh();
    assert.deepEqual(loads, ['host', 'blog', 'post']);
  });

  test('a route info can be compared with a route', async function (assert) {
    map(this.owner, app);
    let host = this.owner.lookup('service:router');
    await visit('/orgs/o1/news/posts/p1');
    let { router } = owners['org.team-blog'];
    let { currentRoute } = host;

    assert.true(router.isWithin(currentRoute, blog.post));
    assert.true(router.isWithin(currentRoute, 'post'));
    assert.true(router.isWithin(currentRoute, 'application'));
    assert.false(router.isWithin(currentRoute, blog.index));
    assert.false(router.isWithin(currentRoute, blog.home));
    assert.true(host.isWithin(currentRoute, app.org));
    assert.true(host.isWithin(currentRoute, app.org['team-blog'].post));
    assert.false(host.isWithin(currentRoute, app.blog.post), 'the other mount');
    assert.false(router.isWithin(null, blog.post), 'there is no `from` on the first transition');

    await router.transitionTo(blog.index);
    let transition = router.transitionTo(blog.post, 'p2');
    await transition;
    let { from } = transition;
    assert.true(router.isWithin(from, blog.index));
    assert.false(router.isWithin(from, blog.post));
  });

  test('a host without a route map value links with the names of its routes', async function (assert) {
    this.owner.register('route-map:blog', blog);
    let links = { home: 'org', author: 'author' };
    map(this.owner, function () {
      this.route('author', { path: '/authors/:author_id' });
      this.route('org', { path: '/orgs/:org_id' }, function () {
        this.mount('blog', { routes: blog, links });
      });
      this.mount('blog', { as: 'by-name', links: { ...links, home: 'index' } });
    });

    await visit('/by-name');
    assert.strictEqual(hrefOf('#home'), '/', 'the map can be found by name');
    await visit('/orgs/o1/blog/comments');
    assert.strictEqual(hrefOf('#post'), '/orgs/o1/blog/posts/p2');
    assert.strictEqual(hrefOf('#author'), '/authors/a1');
    assert.strictEqual(hrefOf('#up'), '/orgs/o1');
  });

  test('a route map value is found by name, and can mount engines without one', async function (assert) {
    this.owner.register('route-map:users', users());
    this.owner.register('route-map:old', function () {
      this.route('page');
    });
    for (let name of ['users', 'old']) {
      this.owner.register(
        `engine:${name}`,
        class extends Engine {
          modules = {};
        }
      );
    }
    let app = routes({ old: mount({ path: '/legacy' }), users: mount(users()) });
    map(this.owner, app);
    let host = this.owner.lookup('service:router');
    await visit('/legacy/page');
    assert.strictEqual(host.currentRouteName, 'old.page');
    assert.strictEqual(host.urlFor(app.old), '/legacy');
    assert.strictEqual(host.urlFor(app.users.list), '/users');

    this.owner.unregister('router:main');

    function users() {
      return routes({ list: route(''), profile: route('/:id') });
    }
  });

  test('a definition can be used in several places', async function (assert) {
    let crud = { create: route(), detail: route('/:id') };
    let app = routes({
      users: route(crud),
      groups: route({ path: '/teams' }, crud),
      flat: route({ deep: route({ resetNamespace: true }, crud) }),
    });
    map(this.owner, app);
    await visit('/');
    let host = this.owner.lookup('service:router');
    assert.strictEqual(host.urlFor(app.users.detail, 1), '/users/1');
    assert.strictEqual(host.urlFor(app.groups.detail, 1), '/teams/1');
    assert.strictEqual(host.urlFor(app.groups.index), '/teams');
    assert.strictEqual(host.urlFor(app.flat.deep.create), '/flat/deep/create');
    assert.strictEqual(host.urlFor('deep.create'), '/flat/deep/create');
  });

  test('a nested engine built by the application still resolves from its mount', async function (assert) {
    this.owner.register('engine:comments', CommentsEngine);
    this.owner.register(
      'engine:blog',
      class extends Engine {
        modules = {};
      }
    );
    map(this.owner, app);

    await visit('/orgs/o1/news/comments');
    assert.strictEqual(getEngineParent(owners['org.team-blog.comments'].owner), this.owner);
    assert.strictEqual(hrefOf('#up'), '/');
  });

  test('an engine that is given the host router service resolves as the host', async function (assert) {
    let host = this.owner.lookup('service:router');
    this.owner.register(
      'engine:blog',
      class extends BlogEngine {
        buildInstance(options) {
          let instance = super.buildInstance(options);
          instance.register('service:router', host, { instantiate: false });
          return instance;
        }
      }
    );
    map(this.owner, app);

    await visit('/blog');
    assert.strictEqual(owners.blog.router, host);
    assert.throws(
      () => owners.blog.router.urlFor(blog.home),
      /it is probably using the host's router service/
    );
    assert.throws(
      () => owners.blog.router.urlFor(blog.post, 'p1'),
      /it is probably using the host's router service/
    );
    assert.strictEqual(hrefOf('#home'), '/', '<LinkTo> does not use that service');
  });

  test('a reference from another route map is an error', async function (assert) {
    map(this.owner, app);
    await visit('/blog/comments');
    let host = this.owner.lookup('service:router');

    assert.throws(
      () => host.urlFor(blog.post, 'p1'),
      /routes.post is from the route map of the engine at 'blog' and the engine at 'org.team-blog', but it was used from the application/
    );
    assert.throws(
      () => owners.blog.router.urlFor(app.about),
      /routes.about is a route of the application, and the engine at 'blog' can't link to it directly. Declare an `external\(\)` route/
    );
    assert.throws(
      () => owners.blog.router.urlFor(app.blog.post, 'p1'),
      /routes.blog.post is a route of the application, and the engine at 'blog' can't link to it directly/
    );
    assert.throws(
      () => owners['blog.comments'].router.urlFor(blog.post, 'p1'),
      /routes.post is a route of the engine at 'blog', and the engine at 'blog.comments' can't link to it directly/
    );
    assert.throws(
      () => host.urlFor(blog.home),
      /routes.home is from the route map of the engine at 'blog' and the engine at 'org.team-blog'/
    );
    assert.throws(
      () => host.urlFor(routes({ stray: route() }).stray),
      /routes.stray is not in the route map of the application/
    );
    assert.throws(
      () => host.urlFor(routes({ about: route() }).about),
      /routes.about looks like a route of the application, but it comes from another route map. The module with the route map was probably loaded twice/
    );
  });

  test('references are plain objects to everything else', async function (assert) {
    assert.strictEqual(`${app.blog.comments.thread}`, 'routes.blog.comments.thread');
    assert.deepEqual(Object.keys(app.author), ['book', 'index']);

    let Maybe = <template>
      {{#if @to}}<LinkTo id='maybe' @route={{@to}}>to</LinkTo>{{/if}}
    </template>;
    this.owner.register('template:application', <template><Maybe @to={{app.about}} /></template>);
    map(this.owner, app);
    await visit('/');
    assert.strictEqual(hrefOf('#maybe'), '/about');
  });

  test('mistakes in links are errors when the router starts', async function (assert) {
    let attempt = (callback) => {
      this.owner.unregister('router:main');
      map(this.owner, callback);
      this.owner.lookup('router:main').setupRouter();
    };
    let about = routes({ about: route() }).about;

    assert.throws(
      () =>
        attempt(routes({ index: route('/'), blog: mount(blog) }, ({ index }) => ({ home: index }))),
      /The engine at 'blog' links to 'author', and its host doesn't say where that is/
    );
    assert.throws(
      () => attempt(routes({ blog: mount(blog) })),
      /The engine at 'blog' links to 'home', and its host doesn't say where that is/
    );
    assert.throws(
      () => attempt(routes({ blog: mount(blog) }, () => ({ home: about, author: about }))),
      /The link 'home' of the engine at 'blog' goes to routes.about, which can't be resolved. routes.about is not in the route map of the application/
    );
    assert.throws(
      () =>
        attempt(
          routes({ about: route(), blog: mount(blog) }, ({ about }) => ({
            home: about,
            author: about,
          }))
        ),
      /The link 'author' of the engine at 'blog' goes to 'about', which has 0 dynamic segment\(s\). The engine passes 1: author_id/
    );
    assert.throws(
      () =>
        attempt(function () {
          this.route('index', { path: '/' });
          this.mount('blog', { routes: blog, links: { home: 'index', author: 'auhtor' } });
        }),
      /The link 'author' of the engine at 'blog' goes to 'auhtor', and there is no such route/
    );
    // `org_id` is in the URL of the blog, `team_id` isn't.
    let app = (target) =>
      routes(
        {
          index: route('/'),
          org: route('/orgs/:org_id', {
            blog: mount(blog),
            author: route('/authors/:author_id'),
            team: route('/teams/:team_id', { author: route('/authors/:author_id') }),
          }),
        },
        (map) => ({ home: map.index, author: target(map) })
      );
    attempt(app(({ org }) => org.author));
    assert.throws(
      () => attempt(app(({ org }) => org.team.author)),
      /The link 'author' of the engine at 'org.blog' goes to 'org.team.author', which also needs 'team_id'. The engine doesn't pass it, and it isn't in the URL of every page of the engine/
    );
  });

  test.if(
    "`refresh` on an engine's router service fails outside the engine",
    DEBUG,
    async function (assert) {
      map(this.owner, app);
      await visit('/blog');
      let { router } = owners.blog;
      await visit('/about');
      assert.throws(() => router.refresh(), /The route "blog" is currently not active/);
    }
  );

  test.if("a route in an engine's map can't have `resetNamespace`", DEBUG, async function (assert) {
    let old = routes({ admin: route({ resetNamespace: true }) });
    map(this.owner, routes({ old: mount(old) }));
    assert.throws(
      () => this.owner.lookup('router:main').setupRouter(),
      /routes.admin of the engine at 'old' has `resetNamespace`, which only works in the application's route map/
    );
  });

  test('passing links on', async function (assert) {
    let middle = routes(
      { inner: mount(comments, { engine: 'comments' }), ...externals(comments) },
      (map) => map
    );
    this.owner.register(
      'engine:middle',
      class extends Engine {
        modules = { './engines/comments.js': CommentsEngine };
      }
    );
    map(
      this.owner,
      routes({ about: route(), middle: mount(middle) }, ({ about }) => ({ up: about }))
    );

    await visit('/middle/inner');
    assert.strictEqual(hrefOf('#up'), '/about');
  });
});

module('Route maps - rendering', function (hooks) {
  setupRenderingTest(hooks);

  test('a link to a reference without a route renders like one to an unknown name', async function (assert) {
    await render(
      <template>
        <LinkTo id='name' @route='nope'>name</LinkTo>
        <LinkTo id='ref' @route={{app.about}}>ref</LinkTo>
        <LinkTo id='external' @route={{blog.home}}>external</LinkTo>
      </template>
    );

    assert.dom('#name').doesNotHaveAttribute('href');
    assert.dom('#ref').doesNotHaveAttribute('href');
    assert.dom('#external').doesNotHaveAttribute('href');
  });
});
