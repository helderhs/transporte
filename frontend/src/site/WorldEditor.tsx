import { MAP_SIZES, MULTIPLIERS, VALUES, WORLD_DEFAULTS, type SettingKey, type SettingSpec, type WorldSettings } from '@engine/game/settings';
import { ArrowLeft, Dices, Loader2, Minus, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api, messageOf, type User, type WorldForm } from './api';
import { Field } from './Landing';
import { go } from './route';
import { TopBar } from './Worlds';

type Saved = WorldForm & { id: string; seed: number; settings: WorldSettings };

const MULTS = MULTIPLIERS.flatMap((g) => g.items);
const show = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 3, useGrouping: false });
/** Número digitado à brasileira ("1,05") ou não ("1.05"). NaN = não é número. */
const parse = (s: string) => (s.trim() ? Number(s.trim().replace(',', '.')) : NaN);
const toClock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const fromClock = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

/** Um multiplicador: 1 é o normal, e o que sai disso fica marcado. */
function Multiplier({ spec, value, disabled, onChange }: { spec: SettingSpec; value: string; disabled: boolean; onChange: (v: string) => void }) {
  const n = parse(value);
  const bad = !(n >= spec.min && n <= spec.max);
  const nudge = (d: number) => onChange(show(Math.max(spec.min, Math.min(spec.max, Math.round(((Number.isNaN(n) ? 1 : n) + d) * 100) / 100))));
  return (
    <div className={`mult ${disabled ? 'fixed' : ''} ${bad ? 'bad' : n !== 1 ? 'changed' : ''}`}>
      <label htmlFor={`m-${spec.key}`}>{spec.label}{spec.hint && <small>{spec.hint}</small>}</label>
      <span className="mult-num">
        <button type="button" disabled={disabled} aria-label={`Diminuir ${spec.label}`} onClick={() => nudge(-0.05)}><Minus size={14} /></button>
        <input id={`m-${spec.key}`} inputMode="decimal" value={value} disabled={disabled} aria-invalid={bad} onFocus={(e) => e.target.select()} onChange={(e) => onChange(e.target.value)} />
        <button type="button" disabled={disabled} aria-label={`Aumentar ${spec.label}`} onClick={() => nudge(0.05)}><Plus size={14} /></button>
      </span>
      {bad && <small className="mult-bad">De {show(spec.min)} a {show(spec.max)}</small>}
    </div>
  );
}

function Block({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="edit-block">
      <header><h2>{title}</h2>{note && <p>{note}</p>}</header>
      <div>{children}</div>
    </section>
  );
}

/** Os campos de número inteiro de um quadro. */
function Limits({ specs, id, values, wrong, onChange }: { specs: SettingSpec[]; id?: string; values: Record<string, string>; wrong: SettingSpec[]; onChange: (k: SettingKey, v: string) => void }) {
  return (
    <div className="limits">
      {specs.map((s) => {
        const locked = !!id && !!s.fixed;
        return (
          <Field key={s.key} label={s.key === 'money' ? 'Dinheiro inicial (R$)' : s.label} hint={locked ? 'Não muda depois de criado' : s.hint}>
            <input inputMode="numeric" value={values[s.key]} disabled={locked} aria-invalid={wrong.includes(s)} onChange={(e) => onChange(s.key, e.target.value.replace(/\D/g, ''))} />
          </Field>
        );
      })}
    </div>
  );
}

/** Página de quem administra: cria um mundo (`id` ausente) ou muda as regras de um que já existe. */
export function WorldEditor({ id, user, onLeave }: { id?: string; user: User; onLeave: () => void }) {
  const [form, setForm] = useState({ name: '', maxPlayers: '8', always: true, open: '08:00', close: '22:00', runsEmpty: false, seed: '', mapSize: WORLD_DEFAULTS.mapSize });
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries([...MULTS, ...VALUES].map((s) => [s.key, show(WORLD_DEFAULTS[s.key])])));
  const [ready, setReady] = useState(!id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [doom, setDoom] = useState('');
  const [name, setName] = useState('');
  const set = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }));
  const put = (k: SettingKey, v: string) => setValues((o) => ({ ...o, [k]: v }));

  useEffect(() => {
    if (!id) return;
    api<{ world: Saved }>('GET', `/admin/worlds/${id}`).then(
      ({ world: w }) => {
        const always = w.open === w.close;
        set({ name: w.name, maxPlayers: String(w.maxPlayers), always, ...(always ? {} : { open: toClock(w.open), close: toClock(w.close) }), runsEmpty: w.runsEmpty, seed: String(w.seed), mapSize: w.settings.mapSize });
        setValues(Object.fromEntries([...MULTS, ...VALUES].map((s) => [s.key, show(w.settings[s.key])])));
        setName(w.name);
        setReady(true);
      },
      (e) => setError(messageOf(e)),
    );
  }, [id]);

  /** só o que ainda pode mudar */
  const live = (s: SettingSpec) => !id || !s.fixed;
  const wrong = [...MULTS, ...VALUES].filter((s) => {
    const n = parse(values[s.key]);
    return live(s) && !(n >= s.min && n <= s.max && (MULTS.includes(s) || Number.isInteger(n)));
  });
  const changed = MULTS.filter((s) => parse(values[s.key]) !== 1);
  const sameHours = !form.always && form.open === form.close;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (wrong.length) return setError(`Confira: ${wrong.map((s) => s.label.toLowerCase()).join(', ')}.`);
    if (sameHours) return setError('O horário de abrir e o de fechar são iguais. Para não ter horário, marque "Aberto o dia inteiro".');
    const settings: Partial<Record<SettingKey, number>> = Object.fromEntries([...MULTS, ...VALUES].filter(live).map((s) => [s.key, parse(values[s.key])]));
    if (!id) settings.mapSize = form.mapSize;
    const body: WorldForm = {
      name: form.name,
      maxPlayers: Number(form.maxPlayers),
      open: form.always ? 0 : fromClock(form.open),
      close: form.always ? 0 : fromClock(form.close),
      runsEmpty: form.runsEmpty,
      ...(!id && form.seed ? { seed: Number(form.seed) } : {}),
      settings,
    };
    setBusy(true);
    try {
      await api(id ? 'PUT' : 'POST', id ? `/admin/worlds/${id}` : '/admin/worlds', body);
      go('/mundos');
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api('DELETE', `/admin/worlds/${id}`);
      go('/mundos');
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar user={user} onLeave={onLeave} />
      <main className="site-main">
        <button className="link-btn" onClick={() => go('/mundos')}><ArrowLeft size={15} /> Mundos</button>
        <div className="site-title"><h1>{id ? name || 'Mundo' : 'Criar mundo'}</h1></div>
        {!ready && !error && <p className="site-wait"><Loader2 size={20} className="spin" /> Buscando as regras</p>}
        {!ready && error && <p className="form-error" role="alert">{error}</p>}
        {ready && (
          <form className="editor" onSubmit={submit}>
            <Block title="O mapa" note={id ? 'O mapa já nasceu: tamanho e número não mudam mais.' : 'O tamanho não muda depois de criado.'}>
              <Field label="Nome do mundo">
                <input value={form.name} required minLength={2} maxLength={40} autoFocus={!id} onChange={(e) => set({ name: e.target.value })} />
              </Field>
              <fieldset className="sizes" disabled={!!id}>
                <legend>Tamanho</legend>
                {MAP_SIZES.map((m) => (
                  <label key={m.size} className={form.mapSize === m.size ? 'on' : ''}>
                    <input type="radio" name="size" checked={form.mapSize === m.size} onChange={() => set({ mapSize: m.size })} />
                    {/* na proporção de verdade */}
                    <i style={{ width: `${(m.size / 1024) * 3.4}rem` }} />
                    <b>{m.label}</b>
                    <small>{m.size} × {m.size}</small>
                  </label>
                ))}
              </fieldset>
              {!id && form.mapSize > 800 && <p className="muted">Cada jogador leva uns 15 segundos para entrar, e o computador precisa de bastante memória.</p>}
              <div className="field-row">
                <Field label="Jogadores, no máximo">
                  <input type="number" min={1} max={64} required value={form.maxPlayers} onChange={(e) => set({ maxPlayers: e.target.value })} />
                </Field>
                <Field label="Número do mapa" hint={id ? undefined : 'O mesmo número gera o mesmo mapa. Vazio, é sorteado.'}>
                  <span className="with-btn">
                    <input inputMode="numeric" maxLength={9} value={form.seed} disabled={!!id} placeholder="Sorteado" onChange={(e) => set({ seed: e.target.value.replace(/\D/g, '').replace(/^0+/, '') })} />
                    {!id && <button type="button" className="btn" onClick={() => set({ seed: String(1 + Math.floor(Math.random() * 999_999)) })}><Dices size={16} /> Sortear</button>}
                  </span>
                </Field>
              </div>
            </Block>

            <Block title="Funcionamento" note="Fora do horário o mundo para. Os jogadores entram para olhar, mas não constroem.">
              <label className="check"><input type="checkbox" checked={form.always} onChange={(e) => set({ always: e.target.checked })} /> Aberto o dia inteiro</label>
              {!form.always && (
                <div className="field-row hours">
                  <Field label="Abre às"><input type="time" required value={form.open} onChange={(e) => set({ open: e.target.value })} /></Field>
                  <Field label="Fecha às"><input type="time" required value={form.close} onChange={(e) => set({ close: e.target.value })} /></Field>
                  {!sameHours && fromClock(form.close) < fromClock(form.open) && <p>Atravessa a meia-noite.</p>}
                </div>
              )}
              <label className="check">
                <input type="checkbox" checked={form.runsEmpty} onChange={(e) => set({ runsEmpty: e.target.checked })} />
                <span>Continua rodando sem ninguém online<small>Desligado, o mundo espera alguém entrar.</small></span>
              </label>
            </Block>

            <Block title="Limites" note="Dinheiro, veículos e trem são por jogador.">
              <Limits specs={VALUES.filter((s) => !s.industry)} {...{ id, values, wrong }} onChange={put} />
            </Block>

            <Block title="Indústrias" note="Passageiros levados até uma indústria viram trabalhadores dela. Com eles, sai mais carga para quem os levou. Só a Usina Elétrica não recebe, porque não produz carga.">
              <Limits specs={VALUES.filter((s) => s.industry)} {...{ id, values, wrong }} onChange={put} />
            </Block>

            <Block title="Multiplicadores" note="1 é o normal; 1,05 é 5% a mais; 0,5 é a metade.">
              <div className="mults">
                {MULTIPLIERS.map((g) => (
                  <div key={g.title}>
                    <h3>{g.title}</h3>
                    {g.items.map((s) => <Multiplier key={s.key} spec={s} value={values[s.key]} disabled={!live(s)} onChange={(v) => put(s.key, v)} />)}
                  </div>
                ))}
              </div>
            </Block>

            {id && (
              <Block title="Apagar o mundo" note="Some para todos os jogadores, com tudo o que construíram. Não tem volta.">
                <Field label={`Para apagar, escreva o nome: ${name}`}>
                  <span className="with-btn">
                    <input value={doom} onChange={(e) => setDoom(e.target.value)} />
                    <button type="button" className="btn danger" disabled={busy || doom.trim() !== name} onClick={remove}><Trash2 size={15} /> Apagar</button>
                  </span>
                </Field>
              </Block>
            )}

            <footer className="editor-bar panel">
              {error ? (
                <p className="form-error" role="alert">{error}</p>
              ) : (
                <p>
                  {changed.length ? `${changed.length} ${changed.length === 1 ? 'multiplicador fora' : 'multiplicadores fora'} do normal` : 'Todos os multiplicadores em 1'}
                  {changed.some(live) && <button type="button" className="link-btn" onClick={() => setValues((v) => ({ ...v, ...Object.fromEntries(MULTS.filter(live).map((s) => [s.key, '1'])) }))}>Voltar para 1</button>}
                </p>
              )}
              <button type="button" className="btn" onClick={() => go('/mundos')}>Cancelar</button>
              <button className="btn main" disabled={busy}>{busy && <Loader2 size={15} className="spin" />}{id ? 'Salvar' : busy ? 'Gerando o mapa' : 'Criar mundo'}</button>
            </footer>
          </form>
        )}
      </main>
    </>
  );
}
