// Renders the field tree from src/lib/schema.js. One labelled control per schema property;
// `data-testid="explorer-input-<path>"` and `data-kind` identify it to tests.

const FORMAT_HINT = {
  identifier: 'Base58 identifier',
  bigint: 'Whole number (sent as BigInt)',
  bytes: 'Bytes as hex or base64',
  hex: 'Hex string',
  protxhash: 'ProTxHash (hex)',
  'platform-address': 'Platform address (bech32m)',
};

const KIND_HINT = {
  list: 'One value per line (or a JSON array)',
  json: 'JSON',
  opaque: 'JSON',
  numeric: 'Whole number',
};

function Control({ field, id, value, onChange, disabled, invalid, describedBy }) {
  const common = {
    id,
    name: field.path,
    disabled,
    'data-testid': `explorer-input-${field.path}`,
    'data-kind': field.kind,
    'aria-describedby': describedBy,
    'aria-invalid': invalid ? 'true' : undefined,
    'aria-required': field.required ? 'true' : undefined,
  };
  const onText = (event) => onChange(field.path, event.currentTarget.value);
  switch (field.kind) {
    case 'boolean':
      return <input {...common} type="checkbox" checked={value === true} onChange={(event) => onChange(field.path, event.currentTarget.checked)} />;
    case 'enum':
    case 'tristate':
      return (
        <select {...common} value={value ?? ''} onChange={onText}>
          <option value="">{field.required ? 'Choose…' : 'Not set (SDK default)'}</option>
          {field.options.map((option) => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}
        </select>
      );
    case 'const':
      return <input {...common} type="text" value={String(field.schema.const)} readOnly />;
    case 'number':
      return <input {...common} type="number" step="any" inputMode="decimal" autoComplete="off" value={value ?? ''} placeholder={field.placeholder} onInput={onText} />;
    case 'list':
      return <textarea {...common} rows={field.rows || 3} spellcheck={false} autoComplete="off" value={value ?? ''} placeholder={field.placeholder} onInput={onText} />;
    case 'json':
    case 'opaque':
      return <textarea {...common} class="explorer-mono" rows={field.rows || 4} spellcheck={false} autoComplete="off" value={value ?? ''} placeholder={field.placeholder} onInput={onText} />;
    default: {
      if (field.multiline) return <textarea {...common} rows={field.rows || 3} spellcheck={false} autoComplete="off" value={value ?? ''} placeholder={field.placeholder} onInput={onText} />;
      // Secrets are masked and never offered to the browser's autofill or password manager.
      const masked = field.secret && !/mnemonic|passphrase/i.test(field.name);
      return (
        <input
          {...common}
          type={masked ? 'password' : 'text'}
          inputMode={field.kind === 'numeric' || field.format === 'bigint' ? 'numeric' : undefined}
          autoComplete={field.secret ? 'off' : 'off'}
          autoCapitalize="off"
          autoCorrect="off"
          spellcheck={false}
          data-secret={field.secret ? 'true' : undefined}
          value={value ?? ''}
          placeholder={field.placeholder}
          onInput={onText}
        />
      );
    }
  }
}

function Field({ field, idPrefix, values, onChange, disabled, errorPath }) {
  if (field.kind === 'group') {
    return (
      <fieldset class="explorer-group" data-path={field.path}>
        <legend>
          {field.label}
          {!field.required && <span class="explorer-optional"> (optional)</span>}
        </legend>
        {field.description && <p class="explorer-help">{field.description}</p>}
        {field.children.map((child) => <Field key={child.path} field={child} idPrefix={idPrefix} values={values} onChange={onChange} disabled={disabled} errorPath={errorPath} />)}
      </fieldset>
    );
  }
  const id = `${idPrefix}-${field.path}`;
  const helpId = `${id}-help`;
  const help = [field.description, FORMAT_HINT[field.format] || KIND_HINT[field.kind]].filter(Boolean).join(' · ');
  const control = (
    <Control field={field} id={id} value={values[field.path]} onChange={onChange} disabled={disabled} invalid={errorPath === field.path} describedBy={help ? helpId : undefined} />
  );
  return (
    <div class={`explorer-field explorer-field-${field.kind}`}>
      {field.kind === 'boolean' ? (
        <label for={id} class="explorer-check">{control} <span>{field.label}</span></label>
      ) : (
        <>
          <label for={id}>
            {field.label}
            {field.required ? <span class="explorer-required" aria-hidden="true"> *</span> : <span class="explorer-optional"> (optional)</span>}
          </label>
          {control}
        </>
      )}
      {help && <p class="explorer-help" id={helpId}>{help}</p>}
    </div>
  );
}

export default function SchemaForm({ fields, idPrefix, values, onChange, disabled, errorPath }) {
  if (!fields.length) return <p class="explorer-help">This operation takes no inputs.</p>;
  return (
    <div class="explorer-fields">
      {fields.map((field) => <Field key={field.path} field={field} idPrefix={idPrefix} values={values} onChange={onChange} disabled={disabled} errorPath={errorPath} />)}
    </div>
  );
}
