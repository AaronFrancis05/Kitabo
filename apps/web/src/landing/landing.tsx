import type { ComponentProps, ReactNode } from "react";
import { paths } from "../account/paths.ts";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { SkipLink } from "../ui/skip-link.tsx";
import { words as shared } from "../ui/words.ts";
import { Chat } from "./chat.tsx";
import { Footer, type FooterLinks, TopBar } from "./frame.tsx";
import styles from "./landing.module.css";
import { Moving } from "./moving.tsx";
import onPhoto from "./on-photo.module.css";
import { Picture } from "./picture.tsx";
import { pictures } from "./pictures.ts";
import { InTheBooks, ProofExample } from "./proof-example.tsx";
import { words } from "./words.ts";

type Said = { title: string; text: string };

const Heading = ({ title, lead }: { title: string; lead?: string }) => (
  <div className={styles.heading}>
    <h2 className={styles.title} data-reveal="title">{title}</h2>
    {lead ? <p className={styles.lead} data-reveal="text">{lead}</p> : null}
  </div>
);

const Point = ({ title, text, children }: Said & { children?: ReactNode }) => (
  <div className={styles.point} data-reveal="point">
    <h3 className={styles.sub}>{title}</h3>
    <p className="type-body-m">{text}</p>
    {children}
  </div>
);

/** A photo with what it shows under it. */
const Shown = ({ photo, opens = "up", className, children, ...said }: Said & Pick<ComponentProps<typeof Picture>, "photo" | "opens" | "className"> & { children?: ReactNode }) => (
  <div className={styles.shown} data-row>
    <Picture {...{ photo, opens, className }} />
    <Point {...said}>{children}</Point>
  </div>
);

const Answers = ({ list }: { list: readonly Said[] }) => (
  <div className={styles.answers}>
    {list.map(({ title, text }) => (
      <div key={title} className={styles.answer} data-reveal="point">
        <h3 className="type-heading-s">{title}</h3>
        <p className="type-body-m">{text}</p>
      </div>
    ))}
  </div>
);

/** The page a stranger sees (F03). Plain HTML, complete without script; what has `data-…` moves when it can (ADR-0055). */
export function Landing(links: FooterLinks) {
  const { hero, problem, send, earned, opens, steps, ready, answers, close } = words;
  const half = Math.ceil(answers.length / 2);
  return (
    <>
      <SkipLink />
      <TopBar />
      <main id="content" tabIndex={-1} className={styles.page}>
        <section className={cx(styles.over, onPhoto.buttons, styles.hero)}>
          <Picture photo={pictures.hero} className={styles.behind} first />
          <div className={styles.words}>
            <h1 className={styles.headline}>{hero.title}</h1>
            <p className={styles.lead}>{hero.lead}</p>
            <div className={styles.actions}>
              <Button href={paths.signUp}>{words.create}</Button>
              <Button variant="secondary" href="#how">{hero.more}</Button>
            </div>
          </div>
        </section>

        <section className={styles.section}>
          <Heading title={problem.title} lead={problem.lead} />
          <div className={styles.problem}>
            <Picture photo={pictures.problem} className={styles.problemPhoto} opens="up" />
            <div className={styles.problems}>{problem.list.map((p) => <Point key={p.title} {...p} />)}</div>
          </div>
        </section>

        <section id="send" className={cx(styles.section, styles.tile)}>
          <Heading title={send.title} lead={send.lead} />
          <div className={styles.ways}>
            <Shown photo={pictures.statement} className={styles.wayPhoto} {...send.statement} />
            <Shown photo={pictures.receipt} className={styles.wayPhoto} {...send.receipt} />
            <Shown photo={pictures.voice} className={styles.wayPhoto} {...send.voice} />
          </div>
        </section>

        <section className={styles.earned}>
          <Picture photo={pictures.earned} className={styles.earnedPhoto} opens="right" />
          <div className={styles.earnedWords}>
            <Heading title={earned.title} lead={earned.lead} />
            <div data-reveal><Chat /></div>
          </div>
        </section>

        <section id="proof" className={cx(styles.section, styles.tile)}>
          <div className={styles.proof}>
            <Heading title={opens.title} lead={opens.lead} />
            <div data-reveal><InTheBooks /></div>
            <div className={styles.example} data-reveal><ProofExample /></div>
            <p className="type-body-m" data-reveal="text">{opens.unbalanced}</p>
          </div>
        </section>

        <section id="how" className={styles.section}>
          <Heading title={steps.title} lead={steps.lead} />
          <Picture photo={pictures.how} className={styles.film} opens="window" />
          <div className={styles.steps}>{steps.list.map((s) => <Point key={s.title} {...s} />)}</div>
        </section>

        <section className={cx(styles.section, styles.tile)}>
          <Heading title={ready.title} />
          <div className={styles.stories}>
            <Shown photo={pictures.lender} opens="right" className={styles.storyPhoto} {...ready.lender} />
            <Shown photo={pictures.tax} opens="left" className={styles.storyPhoto} {...ready.tax}>
              <p className={cx("type-caption", styles.estimate)}>{shared.estimate}</p>
            </Shown>
          </div>
        </section>

        <section id="questions" className={cx(styles.section, styles.questions)}>
          <Heading title={words.questions} />
          <Answers list={answers.slice(0, half)} />
          <Answers list={answers.slice(half)} />
        </section>

        <section className={cx(styles.over, onPhoto.buttons, styles.close)}>
          <Picture photo={pictures.close} className={styles.behind} opens="left" />
          <div className={styles.words}>
            <h2 className={styles.closing} data-reveal="title">{close.title}</h2>
            <p className={styles.lead} data-reveal="text">{close.lead}</p>
            <div className={styles.actions} data-reveal><Button href={paths.signUp}>{words.create}</Button></div>
          </div>
        </section>
      </main>
      <Footer {...links} />
      <Moving />
    </>
  );
}
