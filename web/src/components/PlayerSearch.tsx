import { useState } from "react";
import { useNavigate } from "react-router-dom";

interface Props {
  id: string;
  /** Pre-filled name, for the page that says a name wasn't found. */
  initial?: string;
  autoFocus?: boolean;
  className?: string;
}

/** Name in, vault out. Used in the masthead and on the "no such player" page. */
export function PlayerSearch({ id, initial = "", autoFocus, className = "player-search" }: Props) {
  const [name, setName] = useState(initial);
  const navigate = useNavigate();
  return (
    <form
      className={className}
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const n = name.trim();
        if (n) navigate(`/p/${encodeURIComponent(n)}`);
        if (!initial) setName("");
      }}
    >
      <label htmlFor={id} className="visually-hidden">
        Player name
      </label>
      <input
        id={id}
        aria-label="Player name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={initial ? "Player name" : "Look up a player"}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
      />
      <button type="submit">Look up</button>
    </form>
  );
}
