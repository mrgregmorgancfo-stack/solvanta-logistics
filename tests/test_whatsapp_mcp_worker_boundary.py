import pathlib
import tomllib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]

class WorkerBoundary(unittest.TestCase):
    def test_preview_binding_only(self):
        config = tomllib.loads((ROOT / "workers/supplier-mcp/wrangler.toml").read_text())
        self.assertFalse(config["workers_dev"])
        self.assertFalse(config["preview_urls"])
        self.assertEqual(config["vars"]["SUPPLIER_MCP_ENABLED"], "false")
        self.assertEqual(config["d1_databases"], [{"binding":"DB","database_name":"solvanta-logistics-preview-db","database_id":"a598dd24-7ee5-44a9-a65a-fb9f304e0681"}])
        self.assertEqual(config["routes"], [{"pattern":"mcp.solvantalogistics.com","custom_domain":True}])
        self.assertNotIn("route", config)
        self.assertNotIn("env", config)

if __name__ == "__main__":
    unittest.main()
