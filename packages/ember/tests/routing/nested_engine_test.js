import { moduleFor, ApplicationTestCase, ModuleBasedTestResolver } from 'internal-test-helpers';
import Component from '@glimmer/component';
import Engine, { getEngineParent } from '@ember/engine';
import { setComponentTemplate } from '@glimmer/manager';
import { precompileTemplate } from '@ember/template-compilation';

moduleFor(
  'Nested engines',
  class extends ApplicationTestCase {
    constructor() {
      super(...arguments);

      this.add('template:application', precompileTemplate('app:{{outlet}}'));
      this.router.map(function () {
        this.mount('blog');
      });
    }

    /**
      Registers `blog`, which registers `comments` with itself unless told
      not to, and records the owner each engine renders with.

      @private
    */
    addEngines(blogTemplate, { registerComments = true } = {}) {
      let owners = (this.owners = {});

      function recordOwner(name, template) {
        return setComponentTemplate(
          template,
          class extends Component {
            constructor(owner, args) {
              super(owner, args);
              owners[name] = owner;
            }
          }
        );
      }

      class CommentsEngine extends Engine {
        Resolver = ModuleBasedTestResolver;

        init() {
          super.init(...arguments);
          this.register(
            'template:application',
            recordOwner('comments', precompileTemplate('comments'))
          );
        }
      }

      this.add(
        'engine:blog',
        class extends Engine {
          Resolver = ModuleBasedTestResolver;

          init() {
            super.init(...arguments);
            if (registerComments) {
              this.register('engine:comments', CommentsEngine);
            }
            this.register('template:application', recordOwner('blog', blogTemplate));
          }
        }
      );

      return CommentsEngine;
    }

    parentOf(name) {
      let parent = getEngineParent(this.owners[name]);
      if (parent === this.applicationInstance) {
        return 'application';
      }
      return Object.keys(this.owners).find((key) => this.owners[key] === parent);
    }

    async ['@test a routeless engine is built by the engine that mounts it'](assert) {
      this.addEngines(precompileTemplate('blog:{{mount "comments"}}'));

      await this.visit('/blog');
      assert.strictEqual(this.element.textContent, 'app:blog:comments');
      assert.strictEqual(this.parentOf('comments'), 'blog');
    }

    async ['@test a routable engine is built by the engine that mounts it'](assert) {
      this.addEngines(precompileTemplate('blog:{{outlet}}'));
      this.add('route-map:blog', function () {
        this.mount('comments');
      });

      await this.visit('/blog/comments');
      assert.strictEqual(this.element.textContent, 'app:blog:comments');
      assert.strictEqual(this.parentOf('comments'), 'blog');
    }

    async ['@test a routable engine registered only on the application is built by the application'](
      assert
    ) {
      let CommentsEngine = this.addEngines(precompileTemplate('blog:{{outlet}}'), {
        registerComments: false,
      });
      this.add('engine:comments', CommentsEngine);
      this.add('route-map:blog', function () {
        this.mount('comments');
      });

      await this.visit('/blog/comments');
      assert.strictEqual(this.element.textContent, 'app:blog:comments');
      assert.strictEqual(this.parentOf('comments'), 'application');
    }

    async ['@test a routable engine registered on the application too is still built by the engine that mounts it'](
      assert
    ) {
      let CommentsEngine = this.addEngines(precompileTemplate('blog:{{outlet}}'));
      this.add('engine:comments', CommentsEngine);
      this.add('route-map:blog', function () {
        this.mount('comments');
      });

      await this.visit('/blog/comments');
      assert.strictEqual(this.element.textContent, 'app:blog:comments');
      assert.strictEqual(this.parentOf('comments'), 'blog');
    }
  }
);
