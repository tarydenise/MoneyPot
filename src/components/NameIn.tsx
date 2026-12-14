import { Trans } from 'react-i18next'

/** A sentence with a member's name in gold. The translation marks it as <gold>{{name}}</gold>. */
export default function NameIn({ text, name }: { text: string; name: string }) {
  return (
    <Trans i18nKey={text} values={{ name }} components={{ gold: <span className="gold-text" /> }} shouldUnescape={false} />
  )
}
