"use client";

import { useState } from "react";

interface WalletFormProps {
  onSubmit: (address: string) => void;
  loading: boolean;
}

export default function WalletForm({ onSubmit, loading }: WalletFormProps) {
  const [value, setValue] = useState("");

  return (
    <form
      className="flex flex-col gap-3 sm:flex-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onSubmit(value.trim());
      }}
    >
      <input
        type="text"
        placeholder="0x... address or name.eth"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="flex-1 rounded-md border border-border bg-surface-1 px-4 py-3 text-base text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
      />
      <button
        type="submit"
        disabled={loading || !value.trim()}
        className="btn btn-lg"
      >
        {loading ? "Loading…" : "Check wallet"}
      </button>
    </form>
  );
}
