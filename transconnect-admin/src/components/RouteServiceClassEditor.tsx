import React from 'react';

export interface RouteServiceClassDraft {
  name: string;
  fullRouteFare: string;
  seats: string;
}

export interface RouteServiceClassPayload {
  name: string;
  fullRouteFare: number;
  seatNumbers: string[];
}

export function buildServiceClassPayload(
  drafts: RouteServiceClassDraft[],
  capacity: number,
  defaultFare: number
): RouteServiceClassPayload[] {
  if (!Number.isInteger(capacity) || capacity < 1) {
    throw new Error('Select a bus with at least one seat before configuring classes.');
  }
  if (drafts.length === 0) {
    throw new Error('Add at least one service class.');
  }

  const names = new Set<string>();
  const assignedSeats = new Set<string>();
  const classes = drafts.map((draft, index) => {
    const name = draft.name.trim();
    const fullRouteFare = Number(draft.fullRouteFare || (index === 0 ? defaultFare : NaN));
    const nameKey = name.toLocaleLowerCase();

    if (!name || name.length > 40) {
      throw new Error(`Class ${index + 1} needs a name up to 40 characters.`);
    }
    if (names.has(nameKey)) {
      throw new Error(`Class name "${name}" is duplicated.`);
    }
    if (!Number.isFinite(fullRouteFare) || fullRouteFare <= 0) {
      throw new Error(`Enter a full-route fare greater than zero for ${name}.`);
    }
    names.add(nameKey);

    const seatNumbers: string[] = [];
    const classSeats = new Set<string>();
    const seatInput = draft.seats.trim().toLocaleLowerCase();
    if (seatInput === 'all' && drafts.length === 1) {
      for (let seat = 1; seat <= capacity; seat++) {
        seatNumbers.push(String(seat));
      }
    } else {
      if (!seatInput || seatInput === 'all') {
        throw new Error(`Enter seat numbers or ranges for ${name}; only a single-class route can use "all".`);
      }

      for (const token of seatInput.split(/[,\s]+/).filter(Boolean)) {
        const match = token.match(/^(\d+)(?:-(\d+))?$/);
        if (!match) {
          throw new Error(`Invalid seat range "${token}" for ${name}. Use values such as 1-12, 14.`);
        }

        const first = Number(match[1]);
        const last = Number(match[2] || match[1]);
        if (first < 1 || last < first || last > capacity) {
          throw new Error(`Seat range "${token}" for ${name} is outside this bus's capacity.`);
        }

        for (let seat = first; seat <= last; seat++) {
          const seatNumber = String(seat);
          if (classSeats.has(seatNumber)) {
            throw new Error(`Seat ${seatNumber} is listed more than once for ${name}.`);
          }
          classSeats.add(seatNumber);
          seatNumbers.push(seatNumber);
        }
      }
    }

    for (const seatNumber of seatNumbers) {
      if (assignedSeats.has(seatNumber)) {
        throw new Error(`Seat ${seatNumber} is assigned to more than one class.`);
      }
      assignedSeats.add(seatNumber);
    }

    return { name, fullRouteFare, seatNumbers };
  });

  if (assignedSeats.size !== capacity) {
    const missingSeat = Array.from({ length: capacity }, (_, index) => String(index + 1))
      .find((seatNumber) => !assignedSeats.has(seatNumber));
    throw new Error(`Assign every seat to a class. Seat ${missingSeat} is unassigned.`);
  }

  return classes;
}

interface RouteServiceClassEditorProps {
  drafts: RouteServiceClassDraft[];
  onChange: (drafts: RouteServiceClassDraft[]) => void;
}

const RouteServiceClassEditor: React.FC<RouteServiceClassEditorProps> = ({ drafts, onChange }) => {
  const updateDraft = (index: number, patch: Partial<RouteServiceClassDraft>) => {
    onChange(drafts.map((draft, draftIndex) =>
      draftIndex === index ? { ...draft, ...patch } : draft
    ));
  };

  const addClass = () => {
    onChange([
      ...drafts,
      {
        name: drafts.length === 1 ? 'VIP' : `Class ${drafts.length + 1}`,
        fullRouteFare: '',
        seats: '',
      },
    ]);
  };

  const removeClass = (index: number) => {
    if (drafts.length <= 1) return;
    onChange(drafts.filter((_, draftIndex) => draftIndex !== index));
  };

  return (
    <section className="space-y-4 rounded-lg border border-gray-200 p-4 sm:p-5">
      <div>
        <h3 className="text-base font-semibold text-gray-900">Service classes and fares</h3>
        <p className="mt-1 text-sm text-gray-600">
          You set each class's full-route fare; the system does not recommend or invent fares.
          Intermediate-stop fares currently scale proportionally from the base route fare.
        </p>
        <p className="mt-2 text-sm text-gray-600">
          Assign every seat exactly once. Use seat numbers or ranges, for example 1-12, 14.
          A single-class route may use “all”.
        </p>
      </div>

      {drafts.map((draft, index) => (
        <div key={`${index}-${draft.name}`} className="space-y-4 rounded-md bg-gray-50 p-4">
          <label className="block text-sm font-medium text-gray-700">
            Class name
            <input
              type="text"
              maxLength={40}
              value={draft.name}
              onChange={(event) => updateDraft(index, { name: event.target.value })}
              className="mt-2 min-h-12 w-full rounded-md border border-gray-300 px-4 py-3 text-base"
              placeholder="Standard"
              required
            />
          </label>
          <label className="block text-sm font-medium text-gray-700">
            Full-route fare (UGX)
            <input
              type="number"
              min="1"
              step="1"
              value={draft.fullRouteFare}
              onChange={(event) => updateDraft(index, { fullRouteFare: event.target.value })}
              className="mt-2 min-h-12 w-full rounded-md border border-gray-300 px-4 py-3 text-base"
              placeholder={index === 0 ? 'Uses route fare' : 'e.g. 25000'}
              required={index > 0}
            />
            {index === 0 && (
              <span className="mt-1 block text-xs font-normal text-gray-600">
                Leave blank to use the base route fare.
              </span>
            )}
          </label>
          <label className="block text-sm font-medium text-gray-700">
            Seat numbers
            <input
              type="text"
              value={draft.seats}
              onChange={(event) => updateDraft(index, { seats: event.target.value })}
              className="mt-2 min-h-12 w-full rounded-md border border-gray-300 px-4 py-3 text-base"
              placeholder="all or 1-12, 14"
              required
            />
          </label>
          <button
            type="button"
            onClick={() => removeClass(index)}
            disabled={drafts.length <= 1}
            className="min-h-11 rounded-md border border-gray-300 px-4 py-2 text-sm text-gray-700 disabled:cursor-not-allowed disabled:opacity-50"
            aria-label={`Remove ${draft.name || `class ${index + 1}`}`}
          >
            Remove
          </button>
        </div>
      ))}

      <button
        type="button"
        onClick={addClass}
        disabled={drafts.length >= 12}
        className="rounded-md border border-blue-300 px-3 py-2 text-sm font-medium text-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Add service class
      </button>
    </section>
  );
};

export default RouteServiceClassEditor;
