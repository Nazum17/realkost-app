import f from './form.module.css';

export function ErrorState({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className={f.alert} role="alert">
      {message}{' '}
      {retry && (
        <button type="button" className={`${f.buttonGhost} ${f.small}`} onClick={retry}>
          Coba lagi
        </button>
      )}
    </div>
  );
}
