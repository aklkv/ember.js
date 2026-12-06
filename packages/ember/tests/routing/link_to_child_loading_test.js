import Route from '@ember/routing/route';
import { moduleFor, ApplicationTestCase } from 'internal-test-helpers';
import { precompileTemplate } from '@ember/template-compilation';

moduleFor(
  'Route - links in a parent template while a child route loads',
  class extends ApplicationTestCase {
    constructor() {
      super(...arguments);

      this.router.map(function () {
        this.route('other');
        this.route('projects', { path: '/projects/:project_id' }, function () {
          this.route('list');
          this.route('item', { path: '/item/:item_id' });
        });
      });

      // `projects.list` takes `project_id` from the current route.
      this.add(
        'template:projects',
        precompileTemplate('<LinkTo @route="projects.list" id="list-link">List</LinkTo>{{outlet}}')
      );
      this.add('template:projects.item', precompileTemplate('<p id="item">item</p>'));

      this.add(
        'route:projects.item',
        class extends Route {
          model(params) {
            return new Promise((resolve) => setTimeout(() => resolve(params), 20));
          }
        }
      );
    }

    assertLink(assert) {
      assert.strictEqual(this.currentURL, '/projects/1/item/2');
      assert.strictEqual(
        this.element.querySelector('#list-link').getAttribute('href'),
        '/projects/1/list'
      );
    }

    async ['@test on the first visit'](assert) {
      await this.visit('/projects/1/item/2');
      this.assertLink(assert);
    }

    async ['@test coming from a route without the param'](assert) {
      await this.visit('/other');
      await this.visit('/projects/1/item/2');
      this.assertLink(assert);
    }
  }
);
