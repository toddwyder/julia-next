'use client';

import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { iconSrc } from '../../lib/ingredient-icons';
import { isHeading, type Reading } from '../../lib/recipe-reading/shape';
import { cookableSteps, yieldLabel } from '../../lib/recipe-display';
import { scaledCookStep, scaledLines, scaledLinked, scaledReading, type Linked } from '../../lib/scaled-recipe';
import { seasonNote, servingsOf, servingsText, stepSeasonings, unchangedNote } from '../../lib/scale';
import { isGuess, madeSaid } from '../../lib/servings';
import { namedIngredients, stepWithAmounts, unnamedRows } from '../../lib/step-amounts';
import { agreeCounts } from '../../lib/step-count-words';
import { readSystem, saveSystem, temperatureNote, type System } from '../../lib/units';
import { wordAmount } from '../../lib/word-amount';
import { browserRecipeStorage, markLastStep, markOpened, readLastStep } from '../../lib/recipe-history';
import { errorCode } from '../../lib/report-recipe-event';
import { keepScreenAwake } from '../../lib/wake-lock';
import { useRecipeSource } from './recipe-provider';
import AddToList from './add-to-list';
import DeleteRecipe from './delete-recipe';
import ServingsControl from './servings-control';
import UnitsControl from './units-control';
import VoiceControl, { type VoiceHandle } from './voice-control';
import type { VoiceCommand } from '../../lib/voice-commands';
import styles from './recipes.module.css';

type Row = { ingredientId: string; name: string; amount?: string; notes?: string | null; heading?: boolean; icon?: string };
type Step = { id: string; instruction: string };
type Piece = { text?: string; amount?: string; after?: boolean; key?: string };
type Recipe = {
  id: string; title: string; origin: string; totalMinutes: number | null; notes: string | null;
  source: { label: string; url?: string } | null;
  nutrition: { score: number; glycemicLoad: number; calories: number; protein: number; carbs: number; fat: number } | null;
  content: ({ kind: 'linked' } & Linked) | { kind: 'written'; ingredients: string; steps: string; yield: string | null; reading?: Reading };
};

const STEPS_UNCHANGED = 'Amounts written inside the steps are not changed.';
// Said wherever an estimated weight can show; the source asks to be named.
const WEIGHTS_SOURCE = 'Weights marked “about” are estimates from USDA FoodData Central.';

// Said beside a salt, spice or leavening line that has been more than doubled.
function SeasonNote({ name, factor }: { name: string; factor: number }) {
  const note = seasonNote(name, factor);
  return note ? <span className={styles.scaleNote}>{note}</span> : null;
}

// Amounts in words such as "to taste" are said after the name; "a little" goes before it.
const followsName = (amount: string) => /^(?:to|as) /i.test(amount);

// `pictures` gives a line its own picture in place of the basket, or none at all.
function WrittenLines({ text, rowClass, pictures, factor = 1 }: { text: string; rowClass: string; pictures?: Map<number, string>; factor?: number }) {
  return text.split('\n').map((line, index) => {
    const picture = pictures?.get(index);
    return <Fragment key={index}>
      {index > 0 ? '\n' : null}<span className={line === '' ? styles.blankLine : `${rowClass}${picture?.startsWith('url("/icons/') ? ` ${styles.writtenPicture}` : ''}`}
        style={picture ? { '--picture': picture } as CSSProperties : undefined}>{line}<SeasonNote name={line} factor={factor} /></span>
    </Fragment>;
  });
}

const writtenPictures = (reading: Reading | null | undefined): Map<number, string> => new Map(reading?.ingredients.map((ingredient): [number, string] =>
  [ingredient.line, isHeading(ingredient) ? 'none' : `url("${iconSrc(ingredient.icon)}")`]));

function StepText({ pieces }: { pieces: Piece[] }) {
  return pieces.map((piece, index) => piece.amount
    ? piece.after
      ? <Fragment key={index}> <strong className={styles.stepAmount}>({piece.amount})</strong></Fragment>
      : <Fragment key={index}><strong className={styles.stepAmount}>{piece.amount}</strong> </Fragment>
    : <Fragment key={index}>{piece.text}</Fragment>);
}

// What one step uses, each as a recipe would write it: "⅓ cup sour cream or yogurt".
function StepUses({ rows, factor }: { rows: Row[]; factor: number }) {
  return <ul className={styles.stepUses} data-testid="step-ingredients">
    {rows.map((row, index) => <li key={index}>
      {row.amount ? <><strong>{row.amount}</strong> </> : null}{row.name}
      {row.notes ? <span className={styles.ingredientNotes}>{/^or\b/i.test(row.notes) ? ' ' : ', '}{row.notes}</span> : null}
      <SeasonNote name={row.name} factor={factor} />
    </li>)}
  </ul>;
}

// The full list reads each row as a cook says it, "2 cups flour". A compact list, a step's in
// Preparation or cook mode's own, keeps the name first and the amount at the far side.
function IngredientRows({ rows, factor, compact = false }: { rows: Row[]; factor: number; compact?: boolean }) {
  return <ul className={compact ? styles.portionIngredients : styles.fullIngredients}>
    {rows.map(row => {
      if (row.heading) return <li key={row.ingredientId} className={styles.ingredientHeading}><h3>{row.name}</h3></li>;
      const words = compact || row.amount ? null : wordAmount(row.name, row.notes);
      const amount = compact ? '' : words?.amount ?? row.amount ?? '';
      const after = followsName(amount);
      return <li key={row.ingredientId} data-ingredient-id={row.ingredientId}>
        {compact ? null : <img src={iconSrc(row.icon)} width="56" height="56" alt="" />}
        <span>
          {amount && !after ? <><strong>{amount}</strong> </> : null}
          {words?.name ?? row.name}
          {amount && after ? <> <strong>{amount}</strong></> : null}
          {words ? <span className={styles.ingredientNotes}>{words.rest}</span>
            : row.notes ? <span className={styles.ingredientNotes}>, {row.notes}</span> : null}
          <SeasonNote name={row.name} factor={factor} />
        </span>
        {compact ? <strong className={styles.amount}>{row.amount}</strong> : null}
      </li>;
    })}
  </ul>;
}

// The same note in cook mode, where a step has no ingredient line of its own to carry it.
function SeasonedNames({ names, factor }: { names: string[]; factor: number }) {
  return names.filter(name => seasonNote(name, factor)).map(name => <p key={name} className={styles.scaleNote}>{name}: {seasonNote(name, factor)}</p>);
}

function SectionHeading({ children, id }: { children: ReactNode; id?: string }) {
  return <h2 className={styles.apSectionHeading} id={id}><span aria-hidden="true" className={styles.headingRule} />{children}<span aria-hidden="true" className={styles.headingRule} /></h2>;
}

export default function RecipeView({ recipe }: { recipe: Recipe }) {
  const { scope, report } = useRecipeSource();
  const linked = recipe.content.kind === 'linked';
  // A sample recipe already states its time in the line under its title.
  const facts = [yieldLabel(recipe.content), !linked && recipe.totalMinutes !== null && `${recipe.totalMinutes} min`].filter(Boolean);
  const steps: Step[] = cookableSteps(recipe.content);
  const [lastStep, setLastStep] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [cooking, setCooking] = useState(false);
  const elements = useRef(new Map<string, HTMLElement>());
  const startButton = useRef<HTMLButtonElement>(null);
  const voice = useRef<VoiceHandle>(null);
  const activeId = useRef<string>(null);
  // How many times the recipe is being made. It lives on this screen only and is never stored.
  const [factor, setFactor] = useState(1);
  // Metric or imperial, remembered on this device. The recipe itself keeps its own words.
  const [system, setSystem] = useState<System>('written');
  const made = servingsOf(recipe.content);
  const guess = recipe.content.kind === 'written' && isGuess(recipe.content.yield);
  const words = recipe.content.kind === 'written' ? recipe.content.yield : null;
  const amounts = recipe.content.kind === 'linked' ? scaledLinked(recipe.content, factor, system, true) : null;
  const written = recipe.content.kind === 'written' ? recipe.content : null;
  const reading = written?.reading;
  const writtenList = (times: number, units: System) => written ? <div data-testid={reading ? 'recipe-ingredients-written' : 'recipe-ingredients'} className={styles.writtenIngredients}><WrittenLines text={scaledLines(written.ingredients, times, units, true)} factor={times} rowClass={styles.writtenIngredient} pictures={writtenPictures(reading)} /></div> : null;

  useEffect(() => {
    const storage = browserRecipeStorage();
    const saved = readLastStep(storage, scope, recipe);
    activeId.current = saved;
    setLastStep(saved);
    setSystem(readSystem(storage));
    setRestored(true);
    markOpened(storage, scope, recipe.id);
    const sync = () => {
      setSystem(readSystem(storage));
      const next = readLastStep(storage, scope, recipe);
      activeId.current = next;
      setLastStep(next);
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [scope, recipe]);

  const selectStep = useCallback((id: string) => {
    activeId.current = id;
    setLastStep(id);
    markLastStep(browserRecipeStorage(), scope, recipe.id, id);
  }, [scope, recipe.id]);

  useEffect(() => {
    if (!restored || !linked || cooking) return;
    let reading = false;
    let frame = 0;
    const engage = (event: Event) => {
      if (event.type !== 'keydown' || ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', ' ', 'Home', 'End'].includes((event as KeyboardEvent).key)) reading = true;
    };
    const onScroll = () => {
      if (!reading) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const targetY = Math.min(200, window.innerHeight * 0.3);
        const visible = steps.map(step => ({ id: step.id, box: elements.current.get(step.id)?.getBoundingClientRect() }))
          .filter((step): step is { id: string; box: DOMRect } => Boolean(step.box && step.box.bottom > targetY && step.box.top < window.innerHeight * 0.75));
        const next = visible.sort((a, b) => Math.abs(a.box.top - targetY) - Math.abs(b.box.top - targetY))[0];
        if (next && next.id !== activeId.current) selectStep(next.id);
      });
    };
    for (const event of ['wheel', 'touchmove', 'keydown', 'pointerdown']) window.addEventListener(event, engage, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      for (const event of ['wheel', 'touchmove', 'keydown', 'pointerdown']) window.removeEventListener(event, engage);
      window.removeEventListener('scroll', onScroll);
    };
  }, [restored, linked, cooking, steps, selectStep]);

  useEffect(() => {
    if (!cooking) return;
    return keepScreenAwake(thrown => report({ action: 'wake-lock', outcome: 'failed', code: errorCode(thrown) }));
  }, [cooking, report]);

  function chooseSystem(next: System) {
    setSystem(next);
    saveSystem(browserRecipeStorage(), next);
  }
  function moveTo(id: string) {
    selectStep(id);
    requestAnimationFrame(() => elements.current.get(id)?.focus({ preventScroll: false }));
  }
  function startCooking() {
    if (!steps.length) return;
    setCooking(true);
    moveTo(steps.find(step => step.id === lastStep)?.id ?? steps[0].id);
  }
  function startCookingAndListen() {
    // Cook mode's microphone has to be on the page before this tap ends.
    flushSync(startCooking);
    voice.current?.start();
  }
  function exitCooking() {
    setCooking(false);
    if (!linked) requestAnimationFrame(() => startButton.current?.focus());
  }
  const currentIndex = Math.max(0, steps.findIndex(s => s.id === lastStep));
  const currentStep = steps[currentIndex];
  function moveBySpeech(command: VoiceCommand) {
    const step = steps[currentIndex + (command === 'next' ? 1 : -1)];
    if (!step) return command === 'next' ? 'This is the last step.' : 'This is the first step.';
    moveTo(step.id);
    return null;
  }
  // The pan, the oven and the clock stay as they are, and the screen says so where the recipe names them.
  const shownWords = cooking ? currentStep?.instruction ?? '' : [...steps.map(step => step.instruction), written?.ingredients ?? ''].join('\n');
  const unchanged = unchangedNote(shownWords, factor);
  // Temperatures in a sentence stay as written and are said again beside it.
  const changed = factor !== 1 || system !== 'written';
  const aside = [STEPS_UNCHANGED, unchanged, temperatureNote(shownWords, system), system === 'metric' && WEIGHTS_SOURCE].filter(Boolean).join(' ');

  return <main className={`${styles.apothecaryPage} ${styles.recipePage}`}>
    <article>
      <div className={styles.recipeHead}>
        <Link className={styles.backLink} href="/recipes">← Library</Link>
        <h1 className={styles.displayHeading} data-testid="recipe-title">{recipe.title}</h1>
        {recipe.origin === 'synthetic' ? <p className={styles.recipeProvenance}>Synthetic recipe{recipe.totalMinutes !== null ? ` · ${recipe.totalMinutes} minutes` : ''} · Demonstration only</p> : null}
        {facts.length ? <div className={styles.readControls}>
          {facts.map(fact => <p key={String(fact)} className={styles.servesLabel}>{fact}</p>)}
        </div> : null}
        {!linked && recipe.source ? <p className={styles.recipeProvenance}>
          From <a href={recipe.source.url} target="_blank" rel="noopener noreferrer">{recipe.source.label}<span className={styles.srOnly}> (opens in a new tab)</span></a>
        </p> : null}
        {!facts.length && !recipe.source ? <p className={styles.unavailable}>Servings and timing are unavailable for this written recipe.</p> : null}
      </div>
      {!cooking ? <ServingsControl made={made} guess={guess} words={words} factor={factor} onChange={setFactor} /> : null}
      {!cooking ? <UnitsControl system={system} onChange={chooseSystem} /> : null}
      {!cooking && changed ? <p className={styles.scaleNote}>{aside}</p> : null}
      {steps.length > 0 && !cooking ? <div className={styles.startRow}>
        <button type="button" className={styles.startCooking} ref={startButton} onClick={startCooking}>Start cooking</button>
        <button type="button" className={`${styles.startCooking} ${styles.startListening}`} aria-label="Start cooking and listen" title="Start cooking and listen" onClick={startCookingAndListen}>
          <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" /></svg>
        </button>
      </div> : null}
      {recipe.origin === 'household' && !cooking ? <div className={styles.recipeActions}>
        <Link className={styles.editLink} href={`/recipes/${recipe.id}/edit`}>Edit</Link>
        <DeleteRecipe id={recipe.id} title={recipe.title} />
      </div> : null}
      {steps.length > 0 && !cooking && currentIndex > 0 && steps.some(s => s.id === lastStep) ? <p className={styles.shoppingUnavailable}>Julia remembers your place: step {currentIndex + 1} of {steps.length}.</p> : null}
      {!cooking ? <AddToList recipe={recipe} factor={factor} system={system} /> : null}

      {!cooking ? <section aria-labelledby="ingredients-heading">
        <SectionHeading id="ingredients-heading">{linked ? 'Ingredients' : 'The Ingredients'}</SectionHeading>
        {linked ? <div data-testid="recipe-ingredients"><IngredientRows rows={amounts!.ingredients} factor={factor} /></div>
          : reading ? <>
            <div data-testid="recipe-ingredients"><IngredientRows rows={scaledReading(reading, factor, system, written!.ingredients).ingredients} factor={factor} /></div>
            <details className={styles.writtenCookIngredients}><summary>Ingredients as written{!changed ? '' : system === 'written' ? ' (not scaled)' : factor === 1 ? ' (not converted)' : ' (not scaled or converted)'}</summary>{writtenList(1, 'written')}</details>
          </> : writtenList(factor, system)}
      </section> : null}

      <section aria-labelledby="preparation-heading">
        <SectionHeading id="preparation-heading">Preparation</SectionHeading>
        {cooking ? <div className={styles.cookNavigation} role="group" aria-label="Cook mode">
          <p>Step {currentIndex + 1} of {steps.length}</p>
          <button type="button" disabled={currentIndex <= 0} onClick={() => moveTo(steps[currentIndex - 1].id)}>Previous</button>
          <button type="button" disabled={currentIndex === steps.length - 1} onClick={() => moveTo(steps[currentIndex + 1].id)}>Next</button>
          <button type="button" onClick={exitCooking}>Exit cooking</button>
          <VoiceControl ref={voice} move={moveBySpeech} failed={code => report({ action: 'voice', outcome: 'failed', code })} />
        </div> : null}
        {cooking && changed ? <p className={styles.scaleNote}>{factor === 1 ? null : `Amounts are scaled: ${made === null ? `${factor === 1 / 2 ? 'half' : factor === 2 ? 'double' : 'triple'} the recipe` : madeSaid(words, factor)?.replace(/^M/, 'm') ?? `servings ${guess ? 'about ' : ''}${servingsText(made * factor)}`}. `}{system === 'written' ? null : `Amounts are in ${system} units. `}{aside}</p> : null}
        {linked ? <div className={styles.linkedSteps} data-testid="recipe-steps">
          {steps.map((step, index) => <section key={step.id} id={`step-${step.id}`} data-step-id={step.id}
            ref={element => { if (element) elements.current.set(step.id, element); else elements.current.delete(step.id); }}
            tabIndex={0} aria-label={`Step ${index + 1}`} aria-current={lastStep === step.id ? 'step' : undefined}
            hidden={cooking && currentStep?.id !== step.id}
            className={`${styles.cookingStep} ${lastStep === step.id ? styles.stoppedStep : ''}`}
            onFocus={() => { if (restored) selectStep(step.id); }} onClick={() => selectStep(step.id)}>
            {lastStep === step.id ? <span className={styles.stoppedMarker}>You stopped here</span> : null}
            <div className={`${styles.cartouche} ${styles.stepLabel}`}>
              <span className={styles.stepNumber} aria-hidden="true">{index + 1}</span>
              {cooking ? null : amounts!.steps[index].ingredients.length ? <IngredientRows rows={amounts!.steps[index].ingredients} factor={factor} compact /> : <p className={styles.noIngredients}>No ingredients</p>}
            </div>
            {cooking ? (() => {
              const rows = amounts!.steps[index].ingredients;
              const named = namedIngredients(rows);
              const pieces = agreeCounts(stepWithAmounts(step.instruction, named));
              const rest = unnamedRows(rows, named, pieces);
              return <>
                <p className={styles.instruction}><StepText pieces={pieces} /></p>
                {rest.length ? <p className={styles.alsoUsed}>Also: {rest.map((row: Row) => `${row.name} (${row.amount})`).join(', ')}</p> : null}
                <SeasonedNames names={rows.map((row: Row) => row.name)} factor={factor} />
              </>;
            })() : <p className={styles.instruction}>{step.instruction}</p>}
          </section>)}
        </div> : cooking && currentStep ? <>
          <details className={styles.writtenCookIngredients}>
            <summary>{factor !== 1 ? 'Ingredients, scaled' : system === 'written' ? 'Ingredients as written' : `Ingredients, ${system}`}</summary>
            {/* At another size a read recipe has one list, the recipe screen's own. */}
            {reading && changed ? <div data-testid="recipe-ingredients"><IngredientRows rows={scaledReading(reading, factor, system, written!.ingredients).ingredients} factor={factor} compact /></div> : writtenList(factor, system)}
          </details>
          <section key={currentStep.id} ref={element => { if (element) elements.current.set(currentStep.id, element); else elements.current.delete(currentStep.id); }}
            tabIndex={0} aria-label={`Step ${currentIndex + 1}`} aria-current="step" className={styles.writtenCookStep}>
            {(() => {
              const { pieces, rows } = scaledCookStep(written!, currentStep, factor, system);
              return <>
                <p className={styles.writtenCookInstruction}><StepText pieces={pieces} /></p>
                {rows?.length ? <StepUses rows={rows} factor={factor} /> : null}
                {rows ? null : <SeasonedNames names={stepSeasonings(written!.ingredients, currentStep.instruction, factor)} factor={factor} />}
              </>;
            })()}
          </section>
        </> : <>
          {reading ? null : <p className={styles.unavailable}>Step ingredients have not been linked. The instructions below are preserved as written.</p>}
          <div className={styles.writtenSteps} data-testid="recipe-steps"><WrittenLines text={written!.steps} rowClass={styles.writtenStep} /></div>
        </>}
      </section>
      {recipe.notes ? <section className={styles.recipeNotes}><SectionHeading>Notes</SectionHeading><p>{recipe.notes}</p><p className={styles.sourceLine}>Source · {recipe.source!.label}</p></section> : null}
      <section className={styles.nutrition} aria-labelledby="nutrition-heading">
        <SectionHeading id="nutrition-heading">Nutrition</SectionHeading>
        {recipe.nutrition ? <>
          <p className={styles.estimateNotice}>Estimated per serving. Synthetic, illustrative values.</p>
          <dl className={styles.nutritionSummary}>
            <div><dt>Score <span>estimated</span></dt><dd>~{recipe.nutrition.score} / 100</dd></div>
            <div><dt>Glycemic load <span>estimated</span></dt><dd>~{recipe.nutrition.glycemicLoad} · {recipe.nutrition.glycemicLoad <= 10 ? 'Low' : recipe.nutrition.glycemicLoad < 20 ? 'Medium' : 'High'}</dd></div>
          </dl>
          <dl className={styles.nutritionValues}>{[['Energy', `${recipe.nutrition.calories} kcal`], ['Protein', `${recipe.nutrition.protein} g`], ['Carbohydrate', `${recipe.nutrition.carbs} g`], ['Fat', `${recipe.nutrition.fat} g`]].map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
        </> : <p>Score, glycemic load and per-serving nutrition estimates are unavailable for this written recipe.</p>}
      </section>
      <footer className={styles.recipeFooter}>
        <p>Sharing and Riff are not available yet.</p>
        <Link href="/recipes">Back to the Library</Link>
      </footer>
    </article>
  </main>;
}
