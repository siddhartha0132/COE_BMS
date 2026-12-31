import Chat from '../components/Chat';
import { PageHead } from '../components/ui';

export default function Assistant() {
  return (
    <>
      <PageHead title="Assistant" sub="Find documents and ask what they say, in your own words." />
      <div className="card"><div className="card-b">
        <Chat examples={['How many documents are waiting for approval?', 'Which CSE students of the 2022 batch are missing the semester 5 grade card?', 'Show the documents uploaded this week', 'What do the circulars say about makeup examinations?']} />
      </div></div>
    </>
  );
}
