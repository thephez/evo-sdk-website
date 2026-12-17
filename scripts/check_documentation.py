#!/usr/bin/env python3
"""
Check that Evo SDK documentation artifacts are up to date with api-definitions.json
Outputs a documentation-check-report.txt (similar to wasm-sdk checker) and exits non-zero on errors.
"""

from pathlib import Path
from datetime import datetime
import sys
import json
import re
import subprocess
import hashlib
from html import escape

REPO_ROOT = Path(__file__).resolve().parent.parent
PUBLIC_DIR = REPO_ROOT / 'public'

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from generate_docs import (  # noqa: E402
    OPERATION_INDEX_FILE,
    format_ai_example_block,
    load_transition_operation_examples,
    render_operation_index_module,
    run_sdk_type_extractor,
)


def main():
    api_file = PUBLIC_DIR / 'api-definitions.json'

    docs_file = PUBLIC_DIR / 'docs.html'
    ai_file = PUBLIC_DIR / 'AI_REFERENCE.md'
    type_reference_file = PUBLIC_DIR / 'TYPE_REFERENCE.md'
    type_reference_html_file = PUBLIC_DIR / 'TYPE_REFERENCE.html'
    manifest_file = PUBLIC_DIR / 'docs_manifest.json'
    catalog_file = PUBLIC_DIR / 'sdk-operation-catalog.json'

    errors = []
    warnings = []

    if not api_file.exists():
        errors.append(f"ERROR: api-definitions.json not found at {api_file}")

    for f in (docs_file, ai_file, type_reference_file, type_reference_html_file, catalog_file, manifest_file):
        if not f.exists():
            errors.append(f"ERROR: Missing {f.name}. Run: python3 scripts/generate_docs.py")

    if not errors and manifest_file.exists():
        try:
            manifest = json.loads(manifest_file.read_text(encoding='utf-8'))
        except Exception as e:
            errors.append(f"ERROR: Invalid docs_manifest.json: {e}")
        else:
            sdk_package_file = REPO_ROOT / 'node_modules' / '@dashevo' / 'evo-sdk' / 'package.json'
            if not sdk_package_file.exists():
                errors.append('ERROR: Installed @dashevo/evo-sdk package metadata not found')
            else:
                sdk_package = json.loads(sdk_package_file.read_text(encoding='utf-8'))
                manifest_sdk = manifest.get('sdk_types', {})
                if manifest_sdk.get('version') != sdk_package.get('version'):
                    errors.append(
                        f"ERROR: Generated return types use SDK {manifest_sdk.get('version')}; "
                        f"installed SDK is {sdk_package.get('version')}"
                    )

            try:
                _, derived_sdk_examples = load_transition_operation_examples()
            except Exception as e:
                errors.append(f'ERROR: Rendering transition examples failed: {e}')
                derived_sdk_examples = {}
            extracted = run_sdk_type_extractor(api_file, derived_sdk_examples)
            if extracted.returncode != 0:
                errors.append(f'ERROR: SDK return type extraction failed: {extracted.stderr.strip()}')
                metadata = None
            else:
                metadata = json.loads(extracted.stdout)

            if metadata is not None:
                try:
                    catalog = json.loads(catalog_file.read_text(encoding='utf-8'))
                except Exception as e:
                    errors.append(f'ERROR: Invalid sdk-operation-catalog.json: {e}')
                else:
                    if catalog != metadata:
                        errors.append('ERROR: SDK operation catalog differs from installed declarations; run yarn generate')

                if not OPERATION_INDEX_FILE.exists():
                    errors.append(f'ERROR: Missing {OPERATION_INDEX_FILE.name}; run yarn generate')
                elif OPERATION_INDEX_FILE.read_text(encoding='utf-8') != render_operation_index_module(metadata):
                    errors.append(f'ERROR: {OPERATION_INDEX_FILE.name} differs from installed declarations; run yarn generate')

                expected_operations = len(metadata.get('operations', []))
                expected_methods = len(metadata.get('methods', {}))
                if manifest.get('documented_operations') != expected_operations:
                    errors.append('ERROR: Documentation manifest operation count does not match extracted metadata')
                if manifest.get('resolved_sdk_methods') != expected_methods:
                    errors.append('ERROR: Documentation manifest method count does not match extracted metadata')

                docs_text = docs_file.read_text(encoding='utf-8')
                ai_text = ai_file.read_text(encoding='utf-8')
                # Call-description examples live in code, not api-definitions.json,
                # so the content hashes cannot see them change: compare directly.
                for key, example_code in sorted(derived_sdk_examples.items()):
                    if format_ai_example_block(example_code, key) not in ai_text:
                        errors.append(f'ERROR: AI_REFERENCE.md example for {key} differs from its call description; run yarn generate')
                    if any(escape(line, quote=False) not in docs_text for line in example_code.splitlines()):
                        errors.append(f'ERROR: docs.html example for {key} differs from its call description; run yarn generate')
                if docs_text.count('<div class="returns">') != expected_operations:
                    errors.append(
                        f'ERROR: docs.html must contain return blocks for all {expected_operations} operations'
                    )
                if ai_text.count('\nReturns:\n') != expected_operations:
                    errors.append(
                        f'ERROR: AI_REFERENCE.md must contain return blocks for all {expected_operations} operations'
                    )

            for name, expected_hash in manifest.get('content_sha256', {}).items():
                artifact = PUBLIC_DIR / name
                if not artifact.exists():
                    continue
                actual_hash = hashlib.sha256(artifact.read_bytes()).hexdigest()
                if actual_hash != expected_hash:
                    errors.append(f'ERROR: {name} differs from the generated manifest; run yarn generate')

            if ai_file.exists() and type_reference_file.exists():
                ai_text = ai_file.read_text(encoding='utf-8')
                type_text = type_reference_file.read_text(encoding='utf-8')
                linked_anchors = set(re.findall(r'TYPE_REFERENCE\.md#(type-[a-z0-9-]+)', ai_text))
                declared_anchors = set(re.findall(r'<a id="(type-[a-z0-9-]+)"></a>', type_text))
                missing_anchors = sorted(linked_anchors - declared_anchors)
                if missing_anchors:
                    errors.append(f"ERROR: Missing return type anchors: {', '.join(missing_anchors)}")

            if docs_file.exists() and type_reference_html_file.exists():
                docs_text = docs_file.read_text(encoding='utf-8')
                type_html = type_reference_html_file.read_text(encoding='utf-8')
                linked_anchors = set(re.findall(r'TYPE_REFERENCE\.html#(type-[a-z0-9-]+)', docs_text))
                declared_anchors = set(re.findall(r'id="(type-[a-z0-9-]+)"', type_html))
                missing_anchors = sorted(linked_anchors - declared_anchors)
                if missing_anchors:
                    errors.append(f"ERROR: Missing HTML return type anchors: {', '.join(missing_anchors)}")

    # Compose report
    lines = [
        '=' * 80,
        'Evo SDK Documentation Check',
        '=' * 80,
        f'Timestamp: {datetime.now().isoformat()}',
        ''
    ]
    if not errors and not warnings:
        lines.append('✅ All documentation is up to date!')
    else:
        if warnings:
            lines.append(f'⚠️  {len(warnings)} warnings found:\n')
            lines.extend(warnings)
            lines.append('')
        if errors:
            lines.append(f'❌ {len(errors)} errors found:\n')
            lines.extend(errors)
            lines.append('')
    lines.append('=' * 80)
    if errors:
        lines.append('\nTo fix these errors, run: python3 scripts/generate_docs.py')

    report = '\n'.join(lines)
    print(report)
    (PUBLIC_DIR / 'documentation-check-report.txt').write_text(report, encoding='utf-8')

    sys.exit(1 if errors else 0)

if __name__ == '__main__':
    main()
