import { ArrowDown, ArrowUp, ChevronLeft, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { orderedCategories } from "../../shared/news/catalog.ts";
import { allScopes, countryCodes, countryName, type Home, type Place, placeKey, scopeLabel, validPlace } from "../../shared/news/geography.ts";
import { newsCategories } from "../../shared/news/model.ts";
import { type Labels, useLabels } from "../app/i18n.ts";
import { setPrefs, usePrefs } from "../app/prefs.ts";
import { goBackOr } from "../app/router.ts";
import { Segmented, Switch } from "../ui/controls.tsx";

// Where the news comes from and how it is arranged. Everything is typed in or chosen here and stays on the device:
// no location is detected. With a refresh, only the name of the area being refreshed is sent. Changing these
// preferences never deletes lessons or learner history; earlier news simply stays in its own view until it expires.

function move<T>(list: readonly T[], index: number, by: -1 | 1) {
  const next = [...list];
  const target = index + by;
  if (target < 0 || target >= next.length) return next;
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function NewsSettingsScreen() {
  const labels = useLabels();
  const prefs = usePrefs();
  const news = prefs.news;
  const countries = useMemo(() => countryCodes(labels.lang), [labels.lang]);
  const save = (change: Partial<typeof news>) => setPrefs({ news: { ...news, ...change } });
  const setHome = (change: Partial<Home>) => {
    const home = { ...news.home, ...change };
    save({ home: Object.fromEntries(Object.entries(home).filter(([, value]) => typeof value === "string" && value.trim() !== "")) as Home });
  };
  const scopes = allScopes(news);
  const categories = orderedCategories(news.categoryOrder, []);

  return (
    <div className="screen settings-news">
      <div className="topbar">
        <button type="button" className="icon-button" aria-label={labels.back} onClick={() => goBackOr({ name: "settings" })}><ChevronLeft aria-hidden /></button>
        <div className="topbar-title"><h1>{labels.news}</h1></div>
        <span />
      </div>

      <h2 className="section-label">{labels.home}</h2>
      <div className="group">
        <label className="row stack">
          <span className="row-label">{labels.country}</span>
          <select className="field" value={news.home.country ?? ""} onChange={event => setHome({ country: event.target.value || undefined })}>
            <option value="">{labels.notSet}</option>
            {countries.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
          </select>
        </label>
        <TextRow label={labels.region} value={news.home.region} disabled={!news.home.country} onCommit={region => setHome({ region })} />
        <TextRow label={labels.municipality} value={news.home.municipality} disabled={!news.home.country} onCommit={municipality => setHome({ municipality })} />
        <TextRow label={labels.locality} value={news.home.locality} disabled={!news.home.country} onCommit={locality => setHome({ locality })} />
        <p className="row-hint group-hint">{labels.homeHint}</p>
      </div>

      <h2 className="section-label">{labels.alsoFollow}</h2>
      <div className="group">
        {news.places.map((place, index) => (
          <div key={`${placeKey(place)}-${index}`} className="row place-row">
            <span>
              <span className="row-label">{scopeLabel({ id: placeKey(place), kind: place.kind, country: place.country, region: place.region, municipality: place.municipality, locality: place.locality }, place, labels.lang, labels.scopeGlobal)}</span>
              <span className="row-hint">{placeDescription(place, labels)}</span>
            </span>
            <button type="button" className="icon-button" aria-label={`${labels.remove}: ${place.label ?? place.locality ?? place.region ?? countryName(place.country, labels.lang)}`} onClick={() => save({ places: news.places.filter((_, item) => item !== index) })}>
              <Trash2 aria-hidden />
            </button>
          </div>
        ))}
        <AddPlace labels={labels} countries={countries} defaultCountry={news.home.country} onAdd={place => save({ places: [...news.places, place] })} />
      </div>

      <h2 className="section-label">{labels.newsAreas}</h2>
      <div className="group">
        {scopes.map((item, index) => (
          <OrderRow
            key={item.scope.id}
            label={scopeLabel(item.scope, item.place, labels.lang, labels.scopeGlobal)}
            hint={item.home ? labels.fromHome : undefined}
            shown={!news.hiddenScopes.includes(item.scope.id)}
            labels={labels}
            first={index === 0}
            last={index === scopes.length - 1}
            onShown={shown => save({ hiddenScopes: shown ? news.hiddenScopes.filter(id => id !== item.scope.id) : [...news.hiddenScopes, item.scope.id] })}
            onMove={by => save({ scopeOrder: move(scopes.map(entry => entry.scope.id), index, by) })}
          />
        ))}
        <p className="row-hint group-hint">{labels.newsAreasHint}</p>
      </div>

      <h2 className="section-label">{labels.categories}</h2>
      <div className="group">
        {categories.map((category, index) => (
          <OrderRow
            key={category}
            label={labels[`category_${category}`]}
            shown={!news.hiddenCategories.includes(category)}
            labels={labels}
            first={index === 0}
            last={index === categories.length - 1}
            onShown={shown => save({ hiddenCategories: shown ? news.hiddenCategories.filter(id => id !== category) : [...news.hiddenCategories, category] })}
            onMove={by => save({ categoryOrder: move(categories, index, by) })}
          />
        ))}
        <div className="row">
          <button
            type="button"
            className="button quiet"
            disabled={news.categoryOrder.length === 0 && news.hiddenCategories.length === 0}
            onClick={() => save({ categoryOrder: [...newsCategories], hiddenCategories: [] })}
          >{labels.restoreDefaults}</button>
        </div>
      </div>
    </div>
  );
}

function placeDescription(place: Place, labels: Labels & { lang: string }) {
  const kind = place.kind === "country" ? labels.country : place.kind === "region" ? labels.region : labels.locality;
  const parts = [place.locality, place.municipality, place.region].filter(Boolean);
  return [kind, ...(place.kind === "country" ? [] : parts), countryName(place.country, labels.lang)].filter((item, index, all) => all.indexOf(item) === index).join(" · ");
}

/** A text field that saves when the learner leaves it or presses Enter, not on every keystroke. */
function TextRow({ label, value, disabled, onCommit }: { label: string; value?: string; disabled?: boolean; onCommit: (value: string | undefined) => void }) {
  const [text, setText] = useState(value ?? "");
  const commit = () => {
    if (text.trim() !== (value ?? "")) onCommit(text.trim() || undefined);
  };
  return (
    <label className="row stack">
      <span className="row-label">{label}</span>
      <input className="field" type="text" value={text} disabled={disabled} maxLength={80} autoComplete="off" enterKeyHint="done"
        onChange={event => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) (event.target as HTMLInputElement).blur();
        }}
      />
    </label>
  );
}

function OrderRow({ label, hint, shown, labels, first, last, onShown, onMove }: {
  label: string;
  hint?: string;
  shown: boolean;
  labels: Labels;
  first: boolean;
  last: boolean;
  onShown: (shown: boolean) => void;
  onMove: (by: -1 | 1) => void;
}) {
  return (
    <div className="row order-row">
      <div className="order-switch"><Switch label={label} hint={hint} checked={shown} onChange={onShown} /></div>
      <button type="button" className="icon-button" aria-label={`${labels.moveUp}: ${label}`} disabled={first} onClick={() => onMove(-1)}><ArrowUp aria-hidden /></button>
      <button type="button" className="icon-button" aria-label={`${labels.moveDown}: ${label}`} disabled={last} onClick={() => onMove(1)}><ArrowDown aria-hidden /></button>
    </div>
  );
}

function AddPlace({ labels, countries, defaultCountry, onAdd }: { labels: Labels; countries: { code: string; name: string }[]; defaultCountry?: string; onAdd: (place: Place) => void }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Place["kind"]>("country");
  const [country, setCountry] = useState(defaultCountry ?? "");
  const [region, setRegion] = useState("");
  const [municipality, setMunicipality] = useState("");
  const [locality, setLocality] = useState("");
  const [label, setLabel] = useState("");
  const place: Place = {
    kind,
    country,
    ...(kind !== "country" && region.trim() ? { region: region.trim() } : {}),
    ...(kind === "locality" && municipality.trim() ? { municipality: municipality.trim() } : {}),
    ...(kind === "locality" && locality.trim() ? { locality: locality.trim() } : {}),
    ...(label.trim() ? { label: label.trim() } : {}),
  };
  const valid = !!country && validPlace(place);
  if (!open) {
    return (
      <button type="button" className="row add-place-toggle" aria-expanded={false} onClick={() => setOpen(true)}>
        <Plus aria-hidden />{labels.addArea}
      </button>
    );
  }
  return (
    <div className="add-place">
      <Segmented label={labels.addPlace} value={kind} onChange={setKind} options={[{ value: "country", label: labels.country }, { value: "region", label: labels.region }, { value: "locality", label: labels.locality }]} />
      <label className="row stack">
        <span className="row-label">{labels.country}</span>
        <select className="field" value={country} onChange={event => setCountry(event.target.value)}>
          <option value="">{labels.notSet}</option>
          {countries.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
        </select>
      </label>
      {kind !== "country" && (
        <label className="row stack">
          <span className="row-label">{labels.region}</span>
          <input className="field" type="text" value={region} maxLength={80} autoComplete="off" onChange={event => setRegion(event.target.value)} />
        </label>
      )}
      {kind === "locality" && (
        <>
          <label className="row stack">
            <span className="row-label">{labels.municipality}</span>
            <input className="field" type="text" value={municipality} maxLength={80} autoComplete="off" onChange={event => setMunicipality(event.target.value)} />
          </label>
          <label className="row stack">
            <span className="row-label">{labels.locality}</span>
            <input className="field" type="text" value={locality} maxLength={80} autoComplete="off" onChange={event => setLocality(event.target.value)} />
          </label>
        </>
      )}
      <label className="row stack">
        <span className="row-label">{labels.shownName}</span>
        <input className="field" type="text" value={label} maxLength={40} autoComplete="off" placeholder={labels.optional} onChange={event => setLabel(event.target.value)} />
      </label>
      <div className="row">
        <button type="button" className="button" disabled={!valid} onClick={() => {
          onAdd(place);
          setOpen(false);
          setRegion("");
          setMunicipality("");
          setLocality("");
          setLabel("");
        }}><Plus aria-hidden />{labels.addPlace}</button>
      </div>
    </div>
  );
}
