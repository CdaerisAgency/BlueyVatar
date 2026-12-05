<div class="acp-page-container">
	<div class="row">
		<div class="col-12 col-md-8">
			<h4>BlueyVatar avatars</h4>
			<p class="text-muted">Avatars come from a BlueyVatar delivery host. Each member's email is hashed with SHA-256 on this server. The email never appears in a URL.</p>
			<form role="form" class="blueyvatar-settings">
				<div class="mb-3">
					<label class="form-label" for="baseUrl">Delivery base URL</label>
					<input type="text" class="form-control" id="baseUrl" name="baseUrl" placeholder="{defaultBaseUrl}" />
					<p class="form-text">HTTPS only. Leave empty for {defaultBaseUrl}. Self-hosters enter their own origin.</p>
				</div>
				<div class="mb-3">
					<label class="form-label" for="style">Default image</label>
					<select class="form-select" id="style" name="style">
						<option value="identicon">identicon</option>
						<option value="mp">mp (silhouette)</option>
						<option value="monsterid">monsterid</option>
						<option value="wavatar">wavatar</option>
						<option value="retro">retro</option>
						<option value="robohash">robohash</option>
						<option value="pagan">pagan</option>
						<option value="initials">initials</option>
						<option value="blank">blank</option>
						<option value="404">404 (no image)</option>
					</select>
					<p class="form-text">Shown when a member has no BlueyVatar profile.</p>
				</div>
				<div class="form-check form-switch mb-3">
					<input type="checkbox" class="form-check-input" id="keepUploaded" name="keepUploaded" checked />
					<label class="form-check-label" for="keepUploaded">Keep pictures members uploaded to this forum</label>
				</div>
			</form>
			<button id="save" class="btn btn-primary">Save</button>
		</div>
	</div>
</div>
