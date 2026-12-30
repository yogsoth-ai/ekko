---
name: python-project-layout
description: Place and move Python modules, tests, fixtures, data, notes, and skills in M9140. Use when choosing repository paths, updating imports, or checking packaging after a move.
metadata:
  author: "Kuroshio-0x7E"
  time: "2026/12/24 11:25"
  tags: "skill"
  editor: "Asterion Nightfall"
---

# Python Project Layout

## Directory structure

This repository is dedicated to M9140. **Put modules and packages directly
under `src/`.** Following [PyPA's guidance on the src layout][src], keep
source code, tests, and project data in separate directories at the
repository root.

This example shows where to put a worksheet reader and its tests. Create
directories as you need them.

```text
.
├── pyproject.toml
├── README.md
├── .gitignore
├── src/
│   └── sheet_reader.py
├── tests/
│   ├── test_sheet_reader.py
│   └── data/
│       └── sample.xlsx
├── data/
├── context/
│   ├── 2026-12-24-workbook-format.md
│   └── 2026-12-24-sheet-reader/
│       ├── 2026-12-24-reader-spec.md
│       └── 2026-12-25-implementation-plan.md
├── skills/
│   ├── context-guidelines/
│   │   ├── SKILL.md
│   │   └── agents/
│   │       └── openai.yaml
│   ├── git-usage-guide/
│   ├── navi-usage-guide/
│   └── python-project-layout/
└── images/
```

Save a standalone note directly in `context/` as `YYYY-MM-DD-topic.md`.
For related notes, create a `YYYY-MM-DD-topic/` folder under `context/`
using the shared topic, as shown for the worksheet reader. Give each note
inside its own dated filename. Follow the
[Guidelines for Context Notes](../context-guidelines/SKILL.md) for
every file in either location.

## Where files belong

Choose a location based on how the file is used. An Excel workbook used as
project input belongs in `data/`. A small workbook used only by tests
belongs in `tests/data/`.

| Purpose | Location | What to include |
| --- | --- | --- |
| Setup and usage | `README.md` | At the repository root, describe how to set up the environment, run a minimal example, and run the tests. |
| Build settings and dependencies | [`pyproject.toml`][project] | Declare the build backend, project dependencies, and tool settings at the repository root. Use the project's existing dependency manager and lockfile. |
| Reusable code | `src/` | Put file I/O, validation, and calculations in modules that tests, scripts, and notebooks can import. |
| Automated tests | `tests/` | Test `src/sheet_reader.py` in `tests/test_sheet_reader.py`. Define shared pytest fixtures in `conftest.py` in the closest common parent directory of the tests that use them. |
| Maintenance scripts | `scripts/` | Parse arguments, call project code, and write results. For commands installed with the project, map each command to an importable function in `[project.scripts]`. |
| Exploratory analysis | `notebooks/` | Keep the steps of an analysis together. Move logic shared by multiple notebooks into `src/` and add tests for it. |
| Project data | `data/` | Preserve the original files. As processing stages emerge, use `raw/`, `interim/`, and `processed/` as needed. |
| Context notes | `context/` | Keep conversations, evidence, conclusions, specs, plans, and draft skills here. Group related notes in a dated topic folder. |
| Reusable skills | `skills/` | Use `skills/<name>/SKILL.md`. The undated directory name must match the skill’s frontmatter `name`. Keep UI metadata in `agents/openai.yaml` and optional supporting material inside the skill directory. |
| Images | `images/` | Store project images in the top-level `images/` directory. Link to them with `../images/filename` from a standalone note or `../../images/filename` from a note in a topic folder. |
| Documentation and reports | `docs/`, `reports/` | Put tutorials and API documentation in `docs/` and generated reports in `reports/`. |
| Local environments, caches, and build artifacts | `.venv/`, `__pycache__/`, `.pytest_cache/`, `build/`, `dist/`, `*.egg-info/` | Exclude local artifacts in the root `.gitignore`. Check tracked files separately because `.gitignore` only affects untracked files. |

The data and notebook directories follow the conventions in
[Cookiecutter Data Science][data]. If the workbook
`data/variable_region_sequences_of_70_marketed_fully_human_antibodies.xlsx`
is available, read it in place and write results to a separate path.

## Modules, packages, and imports

- Follow [PEP 8][pep8]. Use short, lowercase package names and separate
  words in module names with underscores. Avoid names such as `csv.py`
  and `typing.py` that would shadow standard library modules.
- Start with one module for a single task. Group related modules into a
  package when they need a shared interface. For example, split worksheet
  I/O into `src/sheets/reader.py` and `src/sheets/writer.py`. Add
  `src/sheets/__init__.py` to make `sheets` a regular package.
- Configure `src/` as the source root and omit `src/__init__.py`. After
  installing the project, use `import sheet_reader` for the standalone
  module or `from sheets import reader` for the package. Run scripts and
  notebooks with the interpreter that has the project installed. Avoid
  editing `sys.path` by hand.
- Accept paths to external data through command-line arguments or
  configuration. Document how relative paths are resolved. Keep bundled
  resources such as templates in the package that uses them and read them
  with [`importlib.resources`][resources].

For a single module or a package using Setuptools, see
[Setuptools configuration and import checks](references/setuptools.md).
With other build backends, follow the project's module discovery settings.

## Moving existing files

1. Review `pyproject.toml`, `README.md`, and the relevant directories to
   identify entry points, import names, and data paths. Run
   `git status --short` to identify changes already in the working tree.
2. Use `rg` to search for old paths, filenames, and import names in source
   code, tests, scripts, notebooks, documentation, and CI configuration.
   Preserve original excerpts in `context/` so readers can trace them back
   to their sources.
3. Move tracked files with `git mv` and update their references. Before
   moving input data, check what reads it. Avoid overwriting a file with
   the same name or leaving two copies of the original that could diverge.

## Verify the move

- For Python changes, install the project in its development environment,
  check the imported file path, and run the relevant tests. Confirm
  [pytest collected the intended tests][pytest]. When packaging or bundled
  resources change, install a wheel in a clean environment and verify the
  installed files from outside the repository.
- For data and documentation, check input paths, output locations, and links
  relative to the new files. For skills, check each directory with the
  `skill-creator` validator and follow its links to any supporting files.
- Review the diff and `git status --short`. Report the moved files, updated
  references, and checks performed.

[src]: https://packaging.python.org/en/latest/discussions/src-layout-vs-flat-layout/
[project]: https://packaging.python.org/en/latest/guides/writing-pyproject-toml/
[pep8]: https://peps.python.org/pep-0008/#package-and-module-names
[resources]: https://docs.python.org/3/library/importlib.resources.html
[pytest]: https://docs.pytest.org/en/stable/explanation/goodpractices.html
[data]: https://cookiecutter-data-science.drivendata.org/#directory-structure
