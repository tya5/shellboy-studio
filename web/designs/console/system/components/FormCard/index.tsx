import type { ComponentChildren, JSX } from "preact";

export function FormCard({ title, fields, submit, feedback, onSubmit }: {
  title: string; fields: ComponentChildren; submit: ComponentChildren; feedback?: ComponentChildren;
  onSubmit: JSX.SubmitEventHandler<HTMLFormElement>;
}) {
  return <div class="sect" role="region" aria-label={title}>
    <div class="section-heading"><h3>{title}</h3></div>
    <form class="form-card-form" onSubmit={onSubmit}>
      {fields}<div class="form-card-submit">{submit}</div>{feedback}
    </form>
  </div>;
}
