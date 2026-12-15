# Blueprint template

Write the body only (the CLI adds the frontmatter). Keep it at about 1,500 words. Mark every gap
with `⚠️ ABERTO`. If there is a seed issue, name it in "Starting point" (`Seed: #<N>`).

````markdown
# Blueprint: <title>

## Starting point

What exists today, and the seed issue if any.

## End point (scenarios)

Two or three concrete scenarios of the finished system in use.

## Out of scope and budget

What stays out, and the scope budget (time, size, cost).

## Parts and boundaries

```mermaid
flowchart LR
  A[Part A] --> B[Part B]
```

| Part | Responsibility | Owner | Boundary (what it never does) |
| ---- | -------------- | ----- | ----------------------------- |

## Contracts between parts

One line per contract, naming both parts: `A -> B: <what crosses, in which form>`.

## Skeleton slice

The thinnest end-to-end slice that proves the parts connect. It is built first.

## Milestones

| Milestone | Parts changed |
| --------- | ------------- |

Each milestone names at least one part from the Parts table.

## Decisions and discarded alternatives

Number decisions D1..Dn in order, with no gaps. The chosen architecture, why, and what would make it
the wrong choice. The alternatives not chosen, with the reason.

## Risks

## Open questions

## Derived items

Empty until the breakdown (epic, Specs, issues) exists.
````
