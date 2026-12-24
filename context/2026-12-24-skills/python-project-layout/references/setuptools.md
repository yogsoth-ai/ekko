# Package a worksheet reader with Setuptools

For a standalone `src/sheet_reader.py`, the distribution name is `m9140`
and the import name is `sheet_reader`. Use the following example with
[Setuptools][setuptools]. If `pyproject.toml` already exists, merge only
the relevant fields into it.

```toml
[build-system]
requires = ["setuptools>=64"]
build-backend = "setuptools.build_meta"

[project]
name = "m9140"
version = "0.1.0"

[tool.setuptools]
package-dir = {"" = "src"}
py-modules = ["sheet_reader"]
```

When you add a top-level `.py` module, list its name in `py-modules`. If
you replace `sheet_reader.py` with a `sheets/` package, remove the module
from `py-modules`, set `where = ["src"]` under
`[tool.setuptools.packages.find]`, and update imports in calling code.

```toml
[tool.setuptools.packages.find]
where = ["src"]
```

## Verify the installation

In a development environment with pip and pytest installed, run these
commands from the repository root for the standalone module.

```sh
python -m pip install -e .
python -I -c "import sheet_reader; print(sheet_reader.__file__)"
python -m pytest
```

For the package version, use `from sheets import reader` and inspect
`reader.__file__`. Confirm that the imported file is under this checkout's
`src/` and that pytest collected the intended tests. Check a built wheel
in a clean environment outside the checkout when changing the package
contents.

[setuptools]: https://setuptools.pypa.io/en/latest/userguide/pyproject_config.html
