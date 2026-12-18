import { describeError, isStaleError } from '../api/client.js';

/** Shows a failed action. For "someone else changed it" errors it says the list was refreshed. */
export default function ErrorNote({ error, localMessage }) {
  if (localMessage) {
    return <p className="form-error" role="alert">{localMessage}</p>;
  }
  if (!error) return null;
  return (
    <p className="form-error" role="alert">
      {describeError(error)}
      {isStaleError(error) && ' The list behind this window has been refreshed; close this window to see the latest.'}
    </p>
  );
}
