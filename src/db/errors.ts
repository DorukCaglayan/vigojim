export class DuplicateNameError extends Error {
  readonly existingName: string;

  constructor(kind: string, existingName: string) {
    super(`A ${kind} named "${existingName}" already exists.`);
    this.name = 'DuplicateNameError';
    this.existingName = existingName;
  }
}

export class NotFoundError extends Error {
  constructor(kind: string, id: number) {
    super(`${kind} ${id} not found.`);
    this.name = 'NotFoundError';
  }
}
