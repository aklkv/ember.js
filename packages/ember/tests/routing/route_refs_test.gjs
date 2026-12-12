import { module, test } from 'qunit';
import { setupApplicationTest, setupRenderingTest } from 'ember-qunit';
import { click, find, render, visit } from '@ember/test-helpers';

import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import Controller from '@ember/controller';
import Engine, { getEngineParent } from '@ember/engine';
import Router from '@ember/routing/router';
import { externalRouteRef, mountRef, routeIn, routeRef } from '@ember/routing/refs';
import { LinkTo } from '@ember/routing';
import { service } from '@ember/service';
import { array, hash } from '@ember/helper';

// The host's routes.
const index = routeRef('index', { path: '/' });
const about = routeRef('about');
const author = routeRef('author', { path: '/authors/:author_id' });
const book = routeRef('book', { path: '/books/:book_id', parent: author });
const org = routeRef('org', { path: '/orgs/:org_id' });

// The `blog` engine's routes.
const blogIndex = routeRef('index', { path: '/' });
const post = routeRef('post', { path: '/posts/:post_id' });
const blogHome = externalRouteRef();
const blogAuthor = externalRouteRef(['author_id']);

// The `comments` engine's routes. `blog` mounts it.
const thread = routeRef('thread', { path: '/threads/:thread_id' });
const commentsUp = externalRouteRef();
const commentsMount = mountRef('comments');

const comments = {
  routes() {
    this.route(thread);
  },
  externalRoutes: { up: commentsUp },
};

const blog = {
  routes() {
    this.route(blogIndex);
    this.route(post);
    this.mount('comments', { ...comments, as: commentsMount, bind: { up: blogHome } });
  },
  externalRoutes: { home: blogHome, author: blogAuthor },
};

// The host's mounts of `blog`.
const mainBlog = mountRef('blog');
const teamBlog = mountRef('team-blog', { path: '/news', parent: org });

// A component that the host and the engine both use.
const Crumb = <template>
  <LinkTo id={{@id}} @route={{@to}}>crumb</LinkTo>
</template>;

module('Route references', function (hooks) {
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
          <LinkTo id='thread' @route={{thread}} @model='t2'>thread</LinkTo>
          <LinkTo id='up' @route={{commentsUp}}>up</LinkTo>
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
          <LinkTo id='root' @route={{blogIndex}}>blog</LinkTo>
          <LinkTo
            id='post'
            @route={{post}}
            @model='p2'
            @current-when={{array post (routeIn commentsMount thread)}}
          >post</LinkTo>
          <LinkTo id='home' @route={{blogHome}}>home</LinkTo>
          <Crumb @id='engine-crumb' @to={{blogHome}} />
          <LinkTo id='author' @route={{blogAuthor}} @model='a1'>author</LinkTo>
          {{outlet}}
        </template>
      },
    };
  }

  let mountTwice = function () {
    this.route(index);
    this.route(about);
    this.route(author, function () {
      this.route(book);
    });
    this.mount('blog', { ...blog, as: mainBlog, bind: { home: index, author } });
    this.route(org, function () {
      this.mount('blog', {
        ...blog,
        as: teamBlog,
        bind: { home: org, author },
      });
    });
  };

  test('the host links to its own routes', async function (assert) {
    this.owner.register(
      'template:application',
      <template>
        <LinkTo id='about' @route={{about}}>about</LinkTo>
        <LinkTo
          id='book'
          @route={{book}}
          @models={{array 'a1' 'b1'}}
          @query={{hash q=1}}
        >book</LinkTo>
        <LinkTo id='string' @route='author.book' @models={{array 'a1' 'b1'}}>book</LinkTo>
        {{outlet}}
      </template>
    );
    map(this.owner, mountTwice);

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
    map(this.owner, mountTwice);

    await visit('/blog/posts/p1');
    assert.strictEqual(hrefOf('#root'), '/blog');
    assert.strictEqual(hrefOf('#post'), '/blog/posts/p2');
    assert.strictEqual(hrefOf('#home'), '/');
    assert.strictEqual(hrefOf('#author'), '/authors/a1');
    assert.dom('#post').hasClass('active', '`@current-when` takes references');

    await visit('/orgs/o1/news/posts/p1');
    assert.strictEqual(hrefOf('#root'), '/orgs/o1/news');
    assert.strictEqual(hrefOf('#post'), '/orgs/o1/news/posts/p2');
    assert.strictEqual(hrefOf('#home'), '/orgs/o1', 'org_id comes from the current URL');
    assert.strictEqual(hrefOf('#author'), '/authors/a1');

    await click('#home');
    assert.strictEqual(this.owner.lookup('service:router').currentURL, '/orgs/o1');
  });

  test('a nested engine can pass a link up to the host', async function (assert) {
    map(this.owner, mountTwice);

    await visit('/blog/comments/threads/t1');
    assert.strictEqual(hrefOf('#thread'), '/blog/comments/threads/t2');
    assert.strictEqual(hrefOf('#up'), '/');
    assert.dom('#post').hasClass('active', '`@current-when` sees a route of the nested engine');

    await visit('/orgs/o1/news/comments/threads/t1');
    assert.strictEqual(hrefOf('#thread'), '/orgs/o1/news/comments/threads/t2');
    assert.strictEqual(hrefOf('#up'), '/orgs/o1');
  });

  test("an engine's own router service resolves references from its mount", async function (assert) {
    map(this.owner, mountTwice);
    let host = this.owner.lookup('service:router');

    await visit('/blog/posts/p1');
    let { router } = owners.blog;
    assert.notStrictEqual(router, host);
    assert.strictEqual(router.urlFor(post, 'p3'), '/blog/posts/p3');
    assert.strictEqual(router.urlFor(blogAuthor, 'a1'), '/authors/a1');
    assert.true(router.isActive(post, 'p1'));
    assert.false(router.isActive(post, 'p9'));
    assert.strictEqual(router.currentRouteName, 'blog.post', 'names are the full ones');
    assert.throws(
      () => router.urlFor('post', 'p1'),
      /The router service of an engine takes route references, not names. Got 'post'/
    );

    await router.transitionTo(post, 'p4');
    assert.strictEqual(host.currentURL, '/blog/posts/p4');
    await router.refresh(post);
    await router.replaceWith(blogAuthor, 'a7');
    assert.strictEqual(host.currentURL, '/authors/a7');
    await router.transitionTo('/about');
    assert.strictEqual(host.currentURL, '/about', 'URLs work');

    await visit('/orgs/o1/news');
    await owners['org.team-blog'].router.transitionTo(post, 'p5');
    assert.strictEqual(host.currentURL, '/orgs/o1/news/posts/p5');
  });

  test("route events fire on an engine's router service", async function (assert) {
    map(this.owner, mountTwice);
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
        <LinkTo id='mount' @route={{mainBlog}}>blog</LinkTo>
        <LinkTo id='team-mount' @route={{teamBlog}} @model='o1'>team blog</LinkTo>
        <LinkTo id='into' @route={{routeIn mainBlog post}} @model='p1'>post</LinkTo>
        <LinkTo id='team-into' @route={{routeIn teamBlog post}} @models={{array 'o1' 'p1'}}>team
          post</LinkTo>
        <LinkTo
          id='deep'
          @route={{routeIn teamBlog (routeIn commentsMount thread)}}
          @models={{array 'o1' 't1'}}
        >thread</LinkTo>
        <Crumb @id='host-crumb' @to={{index}} />
        {{outlet}}
      </template>
    );
    map(this.owner, mountTwice);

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
      '/orgs/o1',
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
              <LinkTo id='old' @route={{blogIndex}} @query={{hash sort='old'}}>old</LinkTo>
              <LinkTo id='default' @route={{blogIndex}} @query={{hash sort='new'}}>new</LinkTo>
              <LinkTo id='sticky' @route={{blogIndex}}>blog</LinkTo>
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
        <LinkTo
          id='into'
          @route={{routeIn mainBlog blogIndex}}
          @query={{hash sort='top'}}
        >in</LinkTo>
        {{outlet}}
      </template>
    );
    map(this.owner, mountTwice);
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
    await owners.blog.router.transitionTo(blogIndex);
    assert.strictEqual(host.currentURL, '/blog?sort=old', 'the value is sticky');

    await visit('/orgs/o1/news');
    assert.dom('#sort').hasText('new', 'the other mount has its own value');
    assert.strictEqual(hrefOf('#sticky'), '/orgs/o1/news');

    let { router } = owners['org.team-blog'];
    await router.transitionTo(blogIndex, { queryParams: { sort: 'old' } });
    assert.strictEqual(host.currentURL, '/orgs/o1/news?sort=old');
    assert.true(router.isActive(blogIndex, { queryParams: { sort: 'old' } }));
    assert.false(router.isActive(blogIndex, { queryParams: { sort: 'new' } }));
  });

  test('a sibling engine can be the target of a binding', async function (assert) {
    let profile = routeRef('profile', { path: '/:user_id' });
    let users = mountRef('users');
    this.owner.register(
      'engine:users',
      class extends Engine {
        modules = {};
      }
    );
    map(this.owner, function () {
      this.route(index);
      this.mount('blog', { ...blog, bind: { home: index, author: routeIn(users, profile) } });
      this.mount('users', {
        as: users,
        routes() {
          this.route(profile);
        },
      });
    });

    await visit('/blog');
    assert.strictEqual(hrefOf('#author'), '/users/a1');
  });

  test('a nested engine built by the application still resolves from its mount', async function (assert) {
    this.owner.register('engine:comments', CommentsEngine);
    this.owner.register(
      'engine:blog',
      class extends Engine {
        modules = {};
      }
    );
    map(this.owner, mountTwice);

    await visit('/orgs/o1/news/comments');
    assert.strictEqual(getEngineParent(owners['org.team-blog.comments'].owner), this.owner);
    assert.strictEqual(hrefOf('#up'), '/orgs/o1');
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
    map(this.owner, mountTwice);

    await visit('/blog');
    assert.strictEqual(owners.blog.router, host);
    assert.throws(
      () => owners.blog.router.urlFor(blogHome),
      /it is probably using the host's router service/
    );
    assert.throws(
      () => owners.blog.router.urlFor(post, 'p1'),
      /it is probably using the host's router service/
    );
    assert.strictEqual(hrefOf('#home'), '/', '<LinkTo> does not use that service');
  });

  test('what a reference cannot stand for is an error', async function (assert) {
    map(this.owner, mountTwice);
    await visit('/blog/comments');
    let host = this.owner.lookup('service:router');

    assert.throws(
      () => host.urlFor(post, 'p1'),
      /routeRef\('post'\) is a route of the engine at 'blog' and the engine at 'org.team-blog'. From the application, say which mount you mean/
    );
    assert.throws(
      () => owners.blog.router.urlFor(about),
      /routeRef\('about'\) is the route 'about' of the application, and the engine at 'blog' can't link to it directly. Declare an external reference/
    );
    assert.throws(
      () => owners['blog.comments'].router.urlFor(post, 'p1'),
      /is the route 'blog.post' of the engine at 'blog', and the engine at 'blog.comments' can't link to it directly/
    );
    assert.throws(
      () => host.urlFor(blogHome),
      /The external route 'home' belongs to the engine at 'blog' and the engine at 'org.team-blog', but it was used from the application/
    );
    assert.throws(
      () => host.urlFor(routeIn(mountRef('gone'), post), 'p1'),
      /mountRef\('gone'\) is not in the route map of the application/
    );
    assert.throws(
      () => host.urlFor(routeRef('stray')),
      /routeRef\('stray'\) is not in the route map of the application/
    );
  });

  test('mistakes in the route map are errors when the router starts', async function (assert) {
    let attempt = (callback) => {
      this.owner.unregister('router:main');
      map(this.owner, callback);
      this.owner.lookup('router:main').setupRouter();
    };

    assert.throws(
      () =>
        attempt(function () {
          this.route(index);
          this.mount('blog', { ...blog, bind: { home: index } });
        }),
      /The external route 'author' of the engine at 'blog' is not bound/
    );
    assert.throws(
      () =>
        attempt(function () {
          this.route(index);
          this.mount('blog', { ...blog, bind: { home: index, author: about } });
        }),
      /The external route 'author' of the engine at 'blog' is bound to routeRef\('about'\), which can't be resolved/
    );
    assert.throws(
      () =>
        attempt(function () {
          this.route(about);
          this.mount('blog', { ...blog, bind: { home: about, author: about } });
        }),
      /The external route 'author' of the engine at 'blog' takes 1 model\(s\), but it is bound to 'about', which has 0/
    );
    assert.throws(
      () =>
        attempt(function () {
          this.route(about);
          this.route('more', function () {
            this.route(about);
          });
        }),
      /routeRef\('about'\) is used twice in the route map of the application, for 'about' and 'more.about'/
    );
    assert.throws(
      () =>
        attempt(function () {
          this.route(book);
        }),
      /routeRef\('book'\) has the dynamic segments \[author_id,book_id\], but the route map gives it \[book_id\]/
    );
    assert.throws(
      () =>
        attempt(function () {
          this.route(about, { path: '/over' });
        }),
      /already has its path/
    );
  });
});

module('Route references - rendering', function (hooks) {
  setupRenderingTest(hooks);

  test('a link to a reference without a route renders like one to an unknown name', async function (assert) {
    await render(
      <template>
        <LinkTo id='name' @route='nope'>name</LinkTo>
        <LinkTo id='ref' @route={{about}}>ref</LinkTo>
        <LinkTo id='external' @route={{blogHome}}>external</LinkTo>
      </template>
    );

    assert.dom('#name').doesNotHaveAttribute('href');
    assert.dom('#ref').doesNotHaveAttribute('href');
    assert.dom('#external').doesNotHaveAttribute('href');
  });
});
