import { useState } from "react";
import { Page } from "../components/Layout.tsx";
import { Empty, ErrorState, Loading } from "../components/states.tsx";
import { loadSkill, paths, useResource } from "../lib/data.ts";
import { Markdown, splitFrontMatter } from "../lib/markdown.tsx";

/** Front matter fields shown in the header besides the name and the description. */
const EXTRA_FIELDS: Record<string, string> = { license: "License", "allowed-tools": "Allowed tools", version: "Version" };

function SkillFileView({ source }: { source: string }) {
  const [raw, setRaw] = useState(false);
  const { meta, body } = splitFrontMatter(source);
  const extras = Object.entries(meta).filter(([k, v]) => k in EXTRA_FIELDS && v);
  return (
    <div className="file">
      <div className="file__head">
        <span className="mono">SKILL.md</span>
        <div className="seg seg--small" role="radiogroup" aria-label="View">
          <label className="seg__opt">
            <input type="radio" name="skill-view" checked={!raw} onChange={() => setRaw(false)} />
            <span>Rendered</span>
          </label>
          <label className="seg__opt">
            <input type="radio" name="skill-view" checked={raw} onChange={() => setRaw(true)} />
            <span>Source</span>
          </label>
        </div>
      </div>
      {raw ? (
        <div className="file__body">
          <pre className="md-code">
            <code>{source}</code>
          </pre>
        </div>
      ) : (
        <>
          {(meta.name || meta.description) && (
            <header className="skill-head">
              <p className="eyebrow">Agent skill</p>
              {meta.name && <h3 className="skill-head__name mono">{meta.name}</h3>}
              {meta.description && <p className="skill-head__desc">{meta.description}</p>}
              {extras.length > 0 && (
                <dl className="skill-head__meta">
                  {extras.map(([k, v]) => (
                    <div key={k}>
                      <dt>{EXTRA_FIELDS[k]}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </header>
          )}
          <div className="file__body">
            <Markdown source={body} headingOffset={2} />
          </div>
        </>
      )}
    </div>
  );
}

export default function Skill() {
  const skill = useResource(paths.skill, loadSkill, true);
  return (
    <Page
      title="Skill"
      narrow
      lede="Pinpoint packaged as an agent skill. The SKILL.md tells an agent how to check a claim chart citation by citation, and the recorded run shows a general agent using it."
    >
      {skill.status === "loading" && <Loading lines={8} />}
      {skill.status === "error" && <ErrorState title="The skill could not be loaded" error={skill.error} onRetry={skill.retry} />}
      {skill.status === "ready" && !skill.data && (
        <Empty title="The skill is not published yet">
          <p>
            This page will show the SKILL.md that lets an agent run Pinpoint, and a recorded run of an agent checking a claim
            chart with it.
          </p>
        </Empty>
      )}
      {skill.status === "ready" && skill.data && (
        <>
          <section className="section section--first" aria-labelledby="skill-h">
            <h2 id="skill-h">SKILL.md</h2>
            {skill.data.skill_md ? <SkillFileView source={skill.data.skill_md} /> : <p className="muted">No SKILL.md in this release.</p>}
          </section>
          <section className="section" aria-labelledby="run-h">
            <h2 id="run-h">A recorded run</h2>
            {skill.data.run ? (
              <div className="file">
                <div className="file__body">
                  <Markdown source={skill.data.run} headingOffset={2} />
                </div>
              </div>
            ) : (
              <p className="muted">No recorded run in this release.</p>
            )}
          </section>
        </>
      )}
    </Page>
  );
}
