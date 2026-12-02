import { redirect } from 'next/navigation';

/** L'écran « Géolocalisation » a fusionné avec le suivi Terrain (Lot 4) : un seul écran pour les positions et les itinéraires. */
export default function GeolocationPage() {
  redirect('/dashboard/collecte/terrain');
}
