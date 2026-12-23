// extension_api/video_download.rs: Desktop owns each website's profile and
// tells every paired browser when it changes.
export function createSiteProfiles({ onChanged }) {
  const profiles = [];
  return {
    preferences: () => ({ version: 3, domains: profiles.map(({ domain }) => domain), profiles }),
    setVideoDownload(domain, choice) {
      let profile = profiles.find(saved => saved.domain === domain);
      if (!profile) profiles.push(profile = { domain, asset: { imageSourcePreference: 'src' } });
      if (choice === 'auto') delete profile.asset.videoDownload;
      else profile.asset.videoDownload = choice;
      onChanged();
      return profile;
    },
  };
}
