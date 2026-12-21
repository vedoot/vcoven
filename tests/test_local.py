import unittest

try:
    import flask
except ImportError:
    flask = None


@unittest.skipUnless(flask, 'Local web tests require Flask')
class LocalBuilderTests(unittest.TestCase):
    def setUp(self):
        from web.local import app
        self.client = app.test_client()

    def test_local_mode(self):
        page = self.client.get('/').get_data(as_text=True)
        self.assertIn('<meta name="vcoven-local"', page)
        self.assertNotIn('Sentry.init(', page)
        self.assertNotIn('googletagmanager.com', page)
        self.assertNotIn('id="web-search"', page)
        for control in ['art-search','art-query','icon-remove','banner-remove','icon-thumb','banner-thumb','banner-cartridge',
                        'cartridge-colors','shell-swatches','sound-intro','sound-frame']:
            self.assertIn(f'id="{control}"', page)

        self.assertLess(page.index('id="cartridge-colors"'), page.index('id="preview-banner"'))
        self.assertNotIn('id="rotate-cartridge"', page)
        self.assertNotIn('id="rotation-options"', page)
        self.assertNotIn('id="sound-skip"', page)
        self.assertLess(page.index('id="art-search"'), page.index('id="icon-zone"'))
        self.assertLess(page.index('id="art-search"'), page.index('id="banner-zone"'))

    def test_local_request_guards(self):
        for headers in [{}, {'Origin': 'https://example.org', 'X-VCoven': 'local'}]:
            self.assertEqual(self.client.post('/local-build', headers=headers).status_code, 403)
        response = self.client.post('/local-build', headers={'Origin':'http://localhost', 'X-VCoven':'local'})
        self.assertEqual(response.status_code, 400)
        self.assertIn('ROM', response.json['error'])
