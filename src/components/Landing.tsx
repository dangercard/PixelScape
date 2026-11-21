import { useState } from 'react';
import type { Recipe } from '../defaults';
import { EXAMPLES, type Example, exampleFile, exampleImage } from '../examples';

interface LandingProps {
  /** Opens a picture in the editor: with an example's recipe, and (`example`) that example's own photo */
  onOpen: (file: File | undefined, recipe?: Recipe, example?: boolean) => void;
  error: string | null;
}

/** Before a photo is open: what it's for, a place to drop one, and an example of each thing it makes */
const Landing: React.FC<LandingProps> = ({ onOpen, error }) => (
  <main className="landing">
    <section className="hero">
      <p className="lede">
        Turn photos into art! Everything happens in your browser, so your
        pictures never leave your device. No uploads, no account, no BS.
      </p>
      <label className="drop">
        <input type="file" accept="image/*" onChange={(e) => onOpen(e.target.files?.[0])} />
        <span className="drop-title">Choose a photo</span>
        <span className="drop-hint">or drop one here, or paste it</span>
        {error && <span className="error">{error}</span>}
      </label>
    </section>

    <section aria-labelledby="examples-title">
      <h2 id="examples-title">Examples on things you can make:</h2>
      <div className="examples">
        {EXAMPLES.map((ex) => (
          <ExampleCard key={ex.id} ex={ex} onOpen={onOpen} />
        ))}
      </div>
    </section>
  </main>
);

const ExampleCard: React.FC<{ ex: Example; onOpen: LandingProps['onOpen'] }> = ({ ex, onOpen }) => {
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);

  const tryIt = async () => {
    if (!ex.before) return;
    setOpening(true);
    setFailed(false);
    try {
      onOpen(await exampleFile(ex.source ?? ex.before), ex.recipe, true);
    } catch {
      setFailed(true);
      setOpening(false);
    }
  };

  return (
    <article className={ex.wide ? 'example wide' : 'example'}>
      <div className="example-art">
        <div className="example-slot">
          {ex.before ? (
            <img src={exampleImage(ex.before)} alt={ex.alt ? `The photo: ${ex.alt}` : 'The photo'} loading="lazy" decoding="async" />
          ) : (
            <span className="placeholder">Before</span>
          )}
        </div>
        <div className="example-slot after">
          {ex.after ? <img src={exampleImage(ex.after)} alt="The pixel art made from it" loading="lazy" decoding="async" /> : <span className="placeholder">After</span>}
        </div>
      </div>
      <div className="example-body">
        <h3>{ex.title}</h3>
        <p>{ex.blurb}</p>
        <div className="example-actions">
          {ex.before && (
            <button className="button" onClick={tryIt} disabled={opening}>
              Try this example
            </button>
          )}
          <label className="button ghost">
            <input type="file" accept="image/*" onChange={(e) => onOpen(e.target.files?.[0], ex.recipe)} />
            Use my photo
          </label>
        </div>
        {failed && <p className="error">This example's photo couldn't be opened.</p>}
      </div>
    </article>
  );
};

export default Landing;
